<?php
// Stellar Apex — API front controller. All /api/* requests route here.
// Same-origin with the SPA on Hostinger, so no CORS is needed.

require_once __DIR__ . '/src/config.php';
require_once __DIR__ . '/src/db.php';
require_once __DIR__ . '/src/http.php';
require_once __DIR__ . '/src/auth.php';
require_once __DIR__ . '/src/audit.php';
require_once __DIR__ . '/src/employees.php';
require_once __DIR__ . '/src/onboarding.php';
require_once __DIR__ . '/src/org.php';
require_once __DIR__ . '/src/attendance.php';
require_once __DIR__ . '/src/payroll.php';
require_once __DIR__ . '/src/accounts.php';
require_once __DIR__ . '/src/documents.php';

set_exception_handler(function (Throwable $e) {
    error_log('[api] ' . $e->getMessage());
    json_error('Internal error', 500);
});

// CORS — only when configured (cross-origin prod, e.g. a tunnelled backend).
// Same-origin deploys leave CORS_ORIGIN empty and emit no headers.
$corsEnv = getenv('CORS_ORIGIN');
if ($corsEnv) {
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    $allowed = array_map('trim', explode(',', $corsEnv));
    if (in_array($origin, $allowed, true)) {
        header("Access-Control-Allow-Origin: $origin");
        header('Vary: Origin');
        header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Entity');
        header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    }
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

// ---- Resolve route: strip everything up to and including '/api' ----
$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '/';
$pos = strpos($uri, '/api');
$path = $pos !== false ? substr($uri, $pos + 4) : $uri;   // e.g. '/employees/123'
$path = '/' . trim($path, '/');
$method = $_SERVER['REQUEST_METHOD'];
$segments = $path === '/' ? [] : explode('/', ltrim($path, '/'));

// ---- Router ----
if ($method === 'GET' && $path === '/health') {
    db()->query('SELECT 1');
    json_response(['ok' => true]);
}

/* ---- PUBLIC: who an emailed invite was sent to, so the form can pre-fill.
   The token is 128 random bits and only ever travels in that person's email. */
if ($method === 'GET' && count($segments) === 3 && $segments[0] === 'onboard' && $segments[1] === 'invite') {
    $invite = get_onboarding_invite($segments[2]);
    if (!$invite) json_error('Not found', 404);
    json_response(['entity' => $invite['entity_id'], 'email' => $invite['email'], 'name' => $invite['name']]);
}

/* ---- PUBLIC field onboarding (no auth; multipart/form-data) ----
   Writes to the pending queue only — never to employees. Photos stored
   outside the web root; IP rate-limited. */
if ($method === 'POST' && $path === '/onboard') {
    $ip = client_ip() ?? '0.0.0.0';
    if (onboard_rate_limited($ip)) json_error('Too many submissions from this connection. Try again later.', 429);

    // Which portal's queue this lands in. Links without an entity predate the
    // per-entity form and belong to Noble.
    $onboardEntity = trim($_POST['entity'] ?? '') ?: 'noble';
    $known = db()->prepare('SELECT id FROM entities WHERE id = ?');
    $known->execute([$onboardEntity]);
    if (!$known->fetch()) json_error('Unknown company', 422);

    $name = trim($_POST['name'] ?? '');
    $designation = strtoupper(trim($_POST['designation'] ?? ''));
    if ($name === '' || mb_strlen($name) > 96) json_error('Name is required', 422);
    // Noble's form asks for a field-sales designation. Other entities' forms do
    // not ask at all (HR sets it when adding the employee), so it stays blank.
    if ($onboardEntity === 'noble') {
        if (!in_array($designation, ONBOARD_DESIGNATIONS, true)) json_error('Designation must be TM, ASM, RSM, or ZSM', 422);
    } else {
        $designation = mb_substr($designation, 0, 16);
    }

    $num = function ($k) {
        $v = trim($_POST[$k] ?? '');
        if ($v === '') return null;
        $v = str_replace([',', ' '], '', $v);
        if (!is_numeric($v) || (float) $v < 0 || (float) $v > 99999999) json_error("Invalid amount for $k", 422);
        return (float) $v;
    };
    $fixedSalary = $num('fixedSalary');
    $expense = $num('expenseComponent');

    // Both email addresses are optional. A form opened from an emailed invite
    // falls back to the address the invite was sent to.
    $emailField = function (string $k, string $label) {
        $v = trim($_POST[$k] ?? '');
        if ($v === '') return null;
        if (!filter_var($v, FILTER_VALIDATE_EMAIL) || strlen($v) > 160) json_error("$label is not a valid email address", 422);
        return $v;
    };
    $personalEmail = $emailField('personalEmail', 'Personal email');
    $officialEmail = $emailField('officialEmail', 'Official email');
    $invite = get_onboarding_invite(trim($_POST['invite'] ?? ''));
    if ($invite && $invite['entity_id'] !== $onboardEntity) $invite = null;
    if ($invite && $personalEmail === null) $personalEmail = $invite['email'];

    // Aadhaar and PAN can be typed, photographed, both, or left for HR to
    // collect later: neither the numbers nor the photos are required.
    $aadhaarNumber = preg_replace('/[\s-]+/', '', (string) ($_POST['aadhaarNumber'] ?? ''));
    if ($aadhaarNumber !== '' && !preg_match('/^[2-9]\d{11}$/', $aadhaarNumber)) json_error('Aadhaar number must be 12 digits', 422);
    $panNumber = strtoupper(preg_replace('/\s+/', '', (string) ($_POST['panNumber'] ?? '')));
    if ($panNumber !== '' && !preg_match('/^[A-Z]{5}\d{4}[A-Z]$/', $panNumber)) json_error('PAN must look like ABCDE1234F', 422);
    if (($aadhaarNumber !== '' || $panNumber !== '') && !onboarding_has_id_numbers()) {
        json_error('This form needs a database update before it can take document numbers. Please try again shortly.', 503);
    }

    $labels = [
        'aadhaarFront' => 'Aadhaar front photo', 'aadhaarBack' => 'Aadhaar back photo',
        'panFront' => 'PAN front photo', 'panBack' => 'PAN back photo',
    ];
    $id = ulid();
    $stored = [];
    foreach (ONBOARD_PHOTOS as $field => $stem) {
        if (empty($_FILES[$field]['tmp_name'])) {
            $stored[$stem] = null;
            continue;
        }
        $fn = store_photo($_FILES[$field], $id, $stem);
        if (str_starts_with($fn, '!')) {
            // Do not leave the photos already stored for a rejected submission.
            foreach (array_filter($stored) as $kept) @unlink(uploads_dir() . '/' . $kept);
            json_error($labels[$field] . ': ' . substr($fn, 1), 422);
        }
        $stored[$stem] = $fn;
    }

    db()->prepare(
        'INSERT INTO onboarding_submissions
           (id, entity_id, name, designation, area, location, fixed_salary, expense_component,
            aadhaar_front_photo, aadhaar_back_photo, pan_front_photo, pan_back_photo, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )->execute([
        $id, $onboardEntity, $name, $designation,
        trim($_POST['area'] ?? '') ?: null,
        trim($_POST['location'] ?? '') ?: null,
        $fixedSalary, $expense,
        $stored['aadhaar_front'], $stored['aadhaar_back'], $stored['pan_front'], $stored['pan_back'], $ip,
    ]);
    if ($aadhaarNumber !== '' || $panNumber !== '') {
        db()->prepare('UPDATE onboarding_submissions SET aadhaar_enc = ?, pan_enc = ? WHERE id = ?')
            ->execute([encrypt_value($aadhaarNumber), encrypt_value($panNumber), $id]);
    }
    if (onboarding_invites_ready()) {
        db()->prepare('UPDATE onboarding_submissions SET personal_email = ?, official_email = ?, invite_id = ? WHERE id = ?')
            ->execute([$personalEmail, $officialEmail, $invite['id'] ?? null, $id]);
        if ($invite) {
            db()->prepare('UPDATE onboarding_invites SET submission_id = ?, submitted_at = NOW() WHERE id = ? AND submission_id IS NULL')
                ->execute([$id, $invite['id']]);
        }
    }
    audit(null, $onboardEntity, null, 'onboard_submit', null, ['submission' => $id, 'name' => $name]);
    json_response(['ok' => true, 'id' => $id], 201);
}

/* ---- Onboarding queue (auth-gated) ---- */
if ($method === 'GET' && $path === '/onboarding') {
    $user = require_auth();
    require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
    json_response(list_onboarding(resolve_entity($user)));
}

if (count($segments) === 4 && $segments[0] === 'onboarding' && $segments[2] === 'photo' && $method === 'GET') {
    $user = require_auth();
    require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
    $row = get_onboarding_row(resolve_entity($user), $segments[1]);
    if (!$row) json_error('Not found', 404); // another entity's submission => 404
    $which = $segments[3]; // aadhaar_front | aadhaar_back | pan_front | pan_back
    if (!in_array($which, array_values(ONBOARD_PHOTOS), true)) json_error('Not found', 404);
    $file = $row[$which . '_photo'] ?? null;
    if (!$file) json_error('Not found', 404);
    $full = uploads_dir() . '/' . basename($file); // basename: no traversal
    if (!is_file($full)) json_error('Not found', 404);
    audit((int) $user['id'], $row['entity_id'], null, 'onboard_photo_view', $segments[3], ['submission' => $row['id']]);
    $mime = match (pathinfo($full, PATHINFO_EXTENSION)) {
        'png' => 'image/png', 'webp' => 'image/webp', default => 'image/jpeg',
    };
    header('Content-Type: ' . $mime);
    header('Content-Length: ' . filesize($full));
    header('Cache-Control: private, no-store');
    readfile($full);
    exit;
}

if ($method === 'POST' && $path === '/auth/login') {
    $b = json_body();
    // "email" is the sign-in name: an email address or an employee code.
    $ident = strtolower(trim((string) ($b['email'] ?? '')));
    $password = (string) ($b['password'] ?? '');
    if ($ident === '' || $password === '') json_error('email and password required', 400);
    $user = find_login_user($ident);
    if ($user && login_throttled((int) $user['id'])) {
        json_error('Too many wrong passwords. Wait ' . LOGIN_FAIL_WINDOW_MIN . ' minutes, or ask an admin to reset the password.', 429);
    }
    if (!$user || !password_verify($password, $user['password_hash'])) {
        if ($user) audit((int) $user['id'], $user['entity_id'], $user['employee_id'], 'login_failed');
        json_error('Invalid credentials', 401);
    }
    // Same answer as a wrong password: nothing here says the account exists.
    if (!account_usable($user)) json_error('Invalid credentials', 401);
    audit((int) $user['id'], $user['entity_id'], $user['employee_id'], 'login');
    json_response(['token' => issue_token($user), 'user' => user_to_api($user)]);
}

if ($method === 'POST' && $path === '/auth/logout') {
    require_auth();
    json_response(['ok' => true]); // stateless — client drops the token
}

if ($method === 'GET' && $path === '/me') {
    $user = require_auth();
    json_response(['user' => user_to_api($user)]);
}

// ---- reference data, settings, org masters; onboarding actions; attendance; payroll ----
// Each handler responds and exits when the route is its own, else returns.
route_org($method, $path, $segments);
route_onboarding_actions($method, $path, $segments);
route_attendance($method, $path, $segments);
route_payroll($method, $path, $segments);
route_accounts($method, $path, $segments);
route_documents($method, $path, $segments);
route_audit($method, $path, $segments);

// ---- /employees ----
if ($path === '/employees' && $method === 'GET') {
    $user = require_auth();
    $entityId = resolve_entity($user);
    if ($user['role'] === SELF_ROLE) {
        // An Employee account's roster is itself, then (with self-service on)
        // everyone below it in the reporting line.
        $ids = self_service_ready() ? self_reach($user) : array_filter([$user['employee_id']]);
        $roster = [];
        foreach ($ids as $rid) {
            if ($r = get_row($entityId, $rid)) $roster[] = self_row_to_api($r);
        }
        json_response($roster);
    }
    json_response(list_employees($entityId, [
        'status'     => $_GET['status'] ?? null,
        'branch'     => $_GET['branch'] ?? null,
        'department' => $_GET['department'] ?? null,
        'q'          => $_GET['q'] ?? null,
    ]));
}

if ($path === '/employees' && $method === 'POST') {
    $user = require_auth();
    require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
    $entityId = resolve_entity($user);
    $body = json_body();
    if ($err = validate_employee($body, $entityId)) json_error($err, 422);
    $stmt = db()->prepare('SELECT code FROM entities WHERE id = ?');
    $stmt->execute([$entityId]);
    $prefix = $stmt->fetch()['code'];
    $created = create_employee($entityId, $prefix, $body);
    remember_designation($entityId, $body['designation'] ?? null);
    audit((int) $user['id'], $entityId, $created['id'], 'create', null, ['code' => $created['code']]);
    json_response($created, 201);
}

if (count($segments) >= 2 && $segments[0] === 'employees') {
    $id = $segments[1];
    $sub = $segments[2] ?? null;

    if ($sub === 'reveal' && $method === 'POST') {
        $user = require_auth();
        // Staff, or the person themselves (an Employee account never gets past
        // require_auth() for anyone else's record).
        // Own record, or a team member's once self-service is on.
        $ownRecord = $user['role'] === SELF_ROLE
            && ($id === $user['employee_id'] || (self_service_ready() && self_can_reach($user, $id)));
        if (!$ownRecord) require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
        $entityId = resolve_entity($user);
        $field = json_body()['field'] ?? '';
        if (!in_array($field, ['aadhaar', 'pan', 'bank'], true)) json_error('field must be aadhaar | pan | bank', 400);
        $row = get_row($entityId, $id);
        if (!$row) json_error('Not found', 404);
        $value = reveal_field($row, $field);
        audit((int) $user['id'], $entityId, $id, "reveal_$field", $field, ['by' => actor_relation($user, $id)]);
        json_response(['field' => $field, 'value' => $value]);
    }

    if ($sub === null && $method === 'GET') {
        $user = require_auth();
        $entityId = resolve_entity($user);
        $row = get_row($entityId, $id);
        if (!$row) json_error('Not found', 404); // cross-entity => 404, never 403
        if ($user['role'] === SELF_ROLE && $id !== $user['employee_id']) {
            audit((int) $user['id'], $entityId, $id, 'profile_view', null, ['by' => 'manager']);
        }
        json_response($user['role'] === SELF_ROLE ? self_row_to_api($row) : row_to_api($row));
    }

    if ($sub === null && $method === 'PUT') {
        $user = require_auth();
        // Staff edit anything. An Employee account edits personal details on
        // its own record or a team member's, and must say why.
        $selfRole = $user['role'] === SELF_ROLE;
        if (!$selfRole) require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
        $entityId = resolve_entity($user);
        $existing = get_row($entityId, $id);
        if (!$existing) json_error('Not found', 404);
        $body = json_body();
        $reason = clean_reason($body['reason'] ?? '');
        unset($body['reason']);
        if ($selfRole) {
            $clean = self_edit_clean($body);
            if (is_string($clean)) json_error($clean, 422);
            $body = $clean;
            if (mb_strlen($reason) < REASON_MIN) json_error('Give a reason for this change (at least ' . REASON_MIN . ' characters)', 422);
        }
        if ($err = validate_employee($body, $entityId, true, $id)) json_error($err, 422);
        // Merge over existing IN CLEARTEXT so a partial PUT preserves omitted
        // sensitive fields (row_to_api alone would carry masks).
        $base = array_merge(row_to_api($existing), decrypt_sensitive($existing));
        $merged = array_merge($base, $body);
        foreach (['bank', 'address', 'emergencyContact'] as $grp) {
            if (isset($body[$grp]) && is_array($body[$grp])) {
                $merged[$grp] = array_merge($base[$grp] ?? [], $body[$grp]);
            }
        }
        $changes = edit_changes($base, $merged, $body);
        if ($selfRole && !$changes) json_error('Nothing was changed', 422);
        $updated = update_employee($entityId, $id, $merged);
        remember_designation($entityId, $merged['designation'] ?? null);
        audit((int) $user['id'], $entityId, $id, 'update', null, array_filter([
            'fields'  => array_keys($body),
            'changes' => $changes ?: null,
            'reason'  => $reason ?: null,
            'by'      => actor_relation($user, $id),
        ], fn ($v) => $v !== null));
        json_response($selfRole ? self_row_to_api(get_row($entityId, $id)) : $updated);
    }

    if ($sub === null && $method === 'DELETE') {
        $user = require_auth();
        require_role($user, 'super_admin', 'entity_admin');
        $entityId = resolve_entity($user);
        $existing = get_row($entityId, $id);
        if (!$existing) json_error('Not found', 404);
        db()->prepare("UPDATE employees SET status = 'exited', exit_date = COALESCE(exit_date, CURDATE()) WHERE id = ? AND entity_id = ?")
            ->execute([$id, $entityId]);
        audit((int) $user['id'], $entityId, $id, 'delete');
        json_response(['ok' => true]);
    }
}

json_error('Not found', 404);
