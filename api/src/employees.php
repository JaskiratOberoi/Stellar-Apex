<?php
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/crypto.php';
require_once __DIR__ . '/mask.php';
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/org.php';

/* ---------- ULID (Crockford base32, dependency-free) ---------- */
function ulid(): string {
    $enc = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    $time = (int) (microtime(true) * 1000);
    $ts = '';
    for ($i = 9; $i >= 0; $i--) { $ts = $enc[$time % 32] . $ts; $time = intdiv($time, 32); }
    $rand = '';
    for ($i = 0; $i < 16; $i++) { $rand .= $enc[random_int(0, 31)]; }
    return $ts . $rand;
}

/* ---------- helpers ---------- */
function null_if_empty(array $obj): ?array {
    foreach ($obj as $v) { if ($v !== null && $v !== '') return $obj; }
    return null;
}

/* ---------- row <-> API shape (docs/BACKEND.md §3) ---------- */
function row_to_api(array $r): array {
    $aadhaar = decrypt_value($r['aadhaar_enc'] ?? null);
    $pan     = decrypt_value($r['pan_enc'] ?? null);
    $account = decrypt_value($r['bank_account_enc'] ?? null);
    return [
        'id'             => $r['id'],
        'code'           => $r['code'],
        'company'        => $r['entity_id'],
        'name'           => $r['name'],
        'photo'          => $r['photo_url'],
        'gender'         => $r['gender'],
        'dob'            => $r['dob'],
        'bloodGroup'     => $r['blood_group'],
        'maritalStatus'  => $r['marital_status'],
        'email'          => $r['email'],
        'personalEmail'  => $r['personal_email'],
        'mobile'         => $r['mobile'],
        'address'        => null_if_empty([
            'line'    => $r['address_line'],
            'city'    => $r['address_city'],
            'state'   => $r['address_state'],
            'pincode' => $r['address_pincode'],
        ]),
        'emergencyContact' => null_if_empty([
            'name'     => $r['ec_name'],
            'relation' => $r['ec_relation'],
            'phone'    => $r['ec_phone'],
        ]),
        'designation'      => $r['designation'],
        'department'       => $r['department'],
        'branch'           => $r['branch'],
        'employmentType'   => $r['employment_type'],
        'workMode'         => $r['work_mode'],
        'reportsTo'        => $r['reports_to'],
        'status'           => $r['status'],
        'joiningDate'      => $r['joining_date'],
        'confirmationDate' => $r['confirmation_date'],
        'lastWorkingDay'   => $r['last_working_day'],
        'exitDate'         => $r['exit_date'],
        'aadhaar'          => mask_aadhaar($aadhaar),
        'pan'              => mask_pan($pan),
        'uan'              => $r['uan'],
        'esiNumber'        => $r['esi_number'],
        'bank'             => null_if_empty([
            'accountName'   => $r['bank_account_name'],
            'accountNumber' => mask_account($account),
            'bankName'      => $r['bank_name'],
            'ifsc'          => $r['bank_ifsc'],
        ]),
    ];
}

/** A person's own record, for an Employee account: the usual shape plus the
 *  name of their manager, since they cannot look the manager up. */
function self_row_to_api(array $r): array {
    $api = row_to_api($r);
    $api['reportsToName'] = null;
    $api['reportsToDesignation'] = null;
    if ($r['reports_to']) {
        $stmt = db()->prepare('SELECT name, designation FROM employees WHERE id = ? AND entity_id = ?');
        $stmt->execute([$r['reports_to'], $r['entity_id']]);
        if ($m = $stmt->fetch()) {
            $api['reportsToName'] = $m['name'];
            $api['reportsToDesignation'] = $m['designation'];
        }
    }
    return $api;
}

// Cleartext sensitive fields (API shape) — for merging a partial PUT. Never sent.
function decrypt_sensitive(array $r): array {
    return [
        'aadhaar' => decrypt_value($r['aadhaar_enc'] ?? null),
        'pan'     => decrypt_value($r['pan_enc'] ?? null),
        'bank'    => [
            'accountName'   => $r['bank_account_name'],
            'accountNumber' => decrypt_value($r['bank_account_enc'] ?? null),
            'bankName'      => $r['bank_name'],
            'ifsc'          => $r['bank_ifsc'],
        ],
    ];
}

// API payload -> DB columns (encrypts sensitive fields).
function api_to_columns(array $b): array {
    $addr = $b['address'] ?? [];
    $ec   = $b['emergencyContact'] ?? [];
    $bank = $b['bank'] ?? [];
    $g = fn($a, $k) => (is_array($a) && isset($a[$k]) && $a[$k] !== '') ? $a[$k] : null;
    $pan = $g($b, 'pan');
    $ifsc = $g($bank, 'ifsc');
    return [
        'name'            => $b['name'] ?? null,
        'photo_url'       => $g($b, 'photo'),
        'gender'          => $g($b, 'gender'),
        'dob'             => $g($b, 'dob'),
        'blood_group'     => $g($b, 'bloodGroup'),
        'marital_status'  => $g($b, 'maritalStatus'),
        'email'           => $g($b, 'email'),
        'personal_email'  => $g($b, 'personalEmail'),
        'mobile'          => $g($b, 'mobile'),
        'address_line'    => $g($addr, 'line'),
        'address_city'    => $g($addr, 'city'),
        'address_state'   => $g($addr, 'state'),
        'address_pincode' => $g($addr, 'pincode'),
        'ec_name'         => $g($ec, 'name'),
        'ec_relation'     => $g($ec, 'relation'),
        'ec_phone'        => $g($ec, 'phone'),
        'designation'     => $g($b, 'designation'),
        'department'      => $g($b, 'department'),
        'branch'          => $g($b, 'branch'),
        'employment_type' => $g($b, 'employmentType'),
        'work_mode'       => $g($b, 'workMode'),
        'reports_to'      => $g($b, 'reportsTo'),
        'status'          => $b['status'] ?? 'probation',
        'joining_date'    => $g($b, 'joiningDate'),
        'confirmation_date' => $g($b, 'confirmationDate'),
        'last_working_day'  => $g($b, 'lastWorkingDay'),
        'exit_date'         => $g($b, 'exitDate'),
        'aadhaar_enc'       => encrypt_value($g($b, 'aadhaar')),
        'pan_enc'           => encrypt_value($pan ? strtoupper($pan) : null),
        'uan'               => $g($b, 'uan'),
        'esi_number'        => $g($b, 'esiNumber'),
        'bank_account_name' => $g($bank, 'accountName'),
        'bank_account_enc'  => encrypt_value($g($bank, 'accountNumber')),
        'bank_name'         => $g($bank, 'bankName'),
        'bank_ifsc'         => $ifsc ? strtoupper($ifsc) : null,
    ];
}

/* ---------- validation ---------- */
function branches_for(string $entityId): array {
    $stmt = db()->prepare('SELECT name FROM branches WHERE entity_id = ?');
    $stmt->execute([$entityId]);
    return array_column($stmt->fetchAll(), 'name');
}

// Returns an error string, or null if valid. $selfId is the employee being
// updated (null on create) so a reporting loop can be rejected.
function validate_employee(array $b, string $entityId, bool $partial = false, ?string $selfId = null): ?string {
    if (!$partial || array_key_exists('name', $b)) {
        if (empty($b['name']) || trim($b['name']) === '') return 'name is required';
    }
    if (isset($b['department']) && $b['department'] !== null && $b['department'] !== '') {
        $departments = table_exists('departments') ? active_names('departments', $entityId) : DEPARTMENTS;
        if (!in_array($b['department'], $departments, true)) return "invalid department: {$b['department']}";
    }
    foreach (['dob', 'joiningDate', 'confirmationDate', 'lastWorkingDay', 'exitDate'] as $k) {
        if (!empty($b[$k]) && !preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $b[$k])) return "$k must be a date (YYYY-MM-DD)";
    }
    if (isset($b['branch']) && $b['branch'] !== null && $b['branch'] !== '') {
        if (!in_array($b['branch'], branches_for($entityId), true)) return "invalid branch for entity: {$b['branch']}";
    }
    if (isset($b['status']) && $b['status'] !== null) {
        if (!in_array($b['status'], STATUSES, true)) return "invalid status: {$b['status']}";
    }
    if (!empty($b['reportsTo'])) {
        $stmt = db()->prepare('SELECT id FROM employees WHERE id = ? AND entity_id = ?');
        $stmt->execute([$b['reportsTo'], $entityId]);
        if (!$stmt->fetch()) return 'reportsTo must reference an employee in the same entity';
        if ($selfId !== null && creates_reporting_cycle($entityId, $selfId, $b['reportsTo'])) {
            return 'That reporting line would create a loop';
        }
    }
    return null;
}

/* ---------- queries (ALWAYS scoped by entityId) ---------- */
function list_employees(string $entityId, array $filters = []): array {
    $where = ['entity_id = ?'];
    $params = [$entityId];
    if (!empty($filters['status']))     { $where[] = 'status = ?';     $params[] = $filters['status']; }
    if (!empty($filters['branch']))     { $where[] = 'branch = ?';     $params[] = $filters['branch']; }
    if (!empty($filters['department'])) { $where[] = 'department = ?'; $params[] = $filters['department']; }
    if (!empty($filters['q'])) {
        $where[] = '(name LIKE ? OR code LIKE ? OR designation LIKE ?)';
        $like = '%' . $filters['q'] . '%';
        array_push($params, $like, $like, $like);
    }
    $sql = 'SELECT * FROM employees WHERE ' . implode(' AND ', $where) . ' ORDER BY code';
    $stmt = db()->prepare($sql);
    $stmt->execute($params);
    return array_map('row_to_api', $stmt->fetchAll());
}

function get_row(string $entityId, string $id): ?array {
    $stmt = db()->prepare('SELECT * FROM employees WHERE id = ? AND entity_id = ?');
    $stmt->execute([$id, $entityId]);
    return $stmt->fetch() ?: null;
}

// Employee code for the Nth employee of an entity. Noble counts up from a
// base of 11000 with no separator (NBL11001, NBL11002, ...); any other entity
// keeps PREFIX-#### (ARS-0001).
const EMPLOYEE_CODE_BASE = ['noble' => 11000];

function employee_code(string $entityId, string $codePrefix, int $seq): string {
    if (isset(EMPLOYEE_CODE_BASE[$entityId])) return $codePrefix . (EMPLOYEE_CODE_BASE[$entityId] + $seq);
    return $codePrefix . '-' . str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
}

// Create with atomic per-entity code generation (SELECT ... FOR UPDATE).
function create_employee(string $entityId, string $codePrefix, array $body): array {
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT next_seq FROM code_counters WHERE entity_id = ? FOR UPDATE');
        $stmt->execute([$entityId]);
        $row = $stmt->fetch();
        $seq = $row ? (int) $row['next_seq'] : 1;
        $code = employee_code($entityId, $codePrefix, $seq);
        $pdo->prepare('UPDATE code_counters SET next_seq = next_seq + 1 WHERE entity_id = ?')->execute([$entityId]);

        $id = ulid();
        $cols = api_to_columns($body);
        $fields = array_merge(['id', 'entity_id', 'code'], array_keys($cols));
        $values = array_merge([$id, $entityId, $code], array_values($cols));
        $placeholders = implode(', ', array_fill(0, count($fields), '?'));
        $sql = 'INSERT INTO employees (' . implode(', ', $fields) . ") VALUES ($placeholders)";
        $pdo->prepare($sql)->execute($values);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return row_to_api(get_row($entityId, $id));
}

function update_employee(string $entityId, string $id, array $body): ?array {
    $cols = api_to_columns($body);
    $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($cols)));
    $values = array_merge(array_values($cols), [$id, $entityId]);
    db()->prepare("UPDATE employees SET $sets WHERE id = ? AND entity_id = ?")->execute($values);
    $row = get_row($entityId, $id);
    return $row ? row_to_api($row) : null;
}

function reveal_field(array $row, string $field): ?string {
    return match ($field) {
        'aadhaar' => decrypt_value($row['aadhaar_enc'] ?? null),
        'pan'     => decrypt_value($row['pan_enc'] ?? null),
        'bank'    => decrypt_value($row['bank_account_enc'] ?? null),
        default   => null,
    };
}

/* ---------- self-service edits (Employee accounts) ---------- */

// What a person may change on their own record or a team member's. Job
// details, the work email, the photo and salary stay with HR and admins.
const SELF_EDITABLE = [
    'name', 'gender', 'dob', 'bloodGroup', 'maritalStatus', 'personalEmail', 'mobile',
    'aadhaar', 'pan', 'uan', 'esiNumber',
    'address'          => ['line', 'city', 'state', 'pincode'],
    'emergencyContact' => ['name', 'relation', 'phone'],
    'bank'             => ['accountName', 'accountNumber', 'bankName', 'ifsc'],
];
// Never written to the audit trail in full.
const AUDIT_HIDDEN_FIELDS = ['aadhaar', 'pan', 'bank.accountNumber'];

/**
 * Check and tidy a self-service edit. Returns the cleaned body, or an error
 * string. Anything outside SELF_EDITABLE is refused rather than ignored, so a
 * person is never told a change was saved when it was not.
 */
function self_edit_clean(array $body) {
    $out = [];
    $text = fn ($v, int $max) => mb_substr(trim(preg_replace('/\s+/u', ' ', (string) $v)), 0, $max);
    foreach ($body as $key => $value) {
        if (isset(SELF_EDITABLE[$key]) && is_array(SELF_EDITABLE[$key])) {
            if (!is_array($value)) return "$key is not valid";
            foreach ($value as $sub => $v) {
                if (!in_array($sub, SELF_EDITABLE[$key], true)) return "You cannot change $key.$sub";
                $out[$key][$sub] = $text($v, 255);
            }
            continue;
        }
        if (!in_array($key, SELF_EDITABLE, true)) return "You cannot change $key. Ask HR to update it.";
        $out[$key] = $text($value, 160);
    }
    if (!$out) return 'Nothing to change';

    if (array_key_exists('name', $out) && mb_strlen($out['name']) < 2) return 'Name is required';
    if (!empty($out['personalEmail']) && !filter_var($out['personalEmail'], FILTER_VALIDATE_EMAIL)) return 'Personal email is not a valid address';
    if (!empty($out['mobile']) && !preg_match('/^\+?[0-9][0-9 -]{8,16}$/', $out['mobile'])) return 'Mobile number is not valid';
    if (!empty($out['aadhaar'])) {
        $out['aadhaar'] = preg_replace('/[\s-]/', '', $out['aadhaar']);
        if (!preg_match('/^[2-9]\d{11}$/', $out['aadhaar'])) return 'Aadhaar must be 12 digits';
    }
    if (!empty($out['pan'])) {
        $out['pan'] = strtoupper($out['pan']);
        if (!preg_match('/^[A-Z]{5}\d{4}[A-Z]$/', $out['pan'])) return 'PAN must look like ABCDE1234F';
    }
    if (!empty($out['uan']) && !preg_match('/^\d{12}$/', $out['uan'])) return 'UAN must be 12 digits';
    if (!empty($out['esiNumber']) && !preg_match('/^\d{10,17}$/', $out['esiNumber'])) return 'ESI number must be 10 to 17 digits';
    if (!empty($out['address']['pincode']) && !preg_match('/^\d{6}$/', $out['address']['pincode'])) return 'Pincode must be 6 digits';
    if (!empty($out['emergencyContact']['phone']) && !preg_match('/^\+?[0-9][0-9 -]{8,16}$/', $out['emergencyContact']['phone'])) return 'Emergency contact phone is not valid';
    if (!empty($out['bank']['accountNumber'])) {
        $out['bank']['accountNumber'] = preg_replace('/\s/', '', $out['bank']['accountNumber']);
        if (!preg_match('/^\d{6,20}$/', $out['bank']['accountNumber'])) return 'Bank account number must be 6 to 20 digits';
    }
    if (!empty($out['bank']['ifsc'])) {
        $out['bank']['ifsc'] = strtoupper($out['bank']['ifsc']);
        if (!preg_match('/^[A-Z]{4}0[A-Z0-9]{6}$/', $out['bank']['ifsc'])) return 'IFSC must look like SBIN0001234';
    }
    return $out;
}

/**
 * What an edit actually changed, for the audit trail: field => [before, after].
 * $before / $after are records in API shape with sensitive values in clear;
 * those are reported as changed without their values.
 */
function edit_changes(array $before, array $after, array $body): array {
    $changes = [];
    $note = function (string $field, $old, $new) use (&$changes): void {
        if (is_array($old) || is_array($new)) {
            if ($old != $new) $changes[$field] = ['(changed)', '(changed)'];
            return;
        }
        $old = ($old === null || $old === '') ? null : (string) $old;
        $new = ($new === null || $new === '') ? null : (string) $new;
        if ($old === $new) return;
        $changes[$field] = in_array($field, AUDIT_HIDDEN_FIELDS, true)
            ? ['(hidden)', '(hidden)']
            : [$old === null ? null : mb_substr($old, 0, 80), $new === null ? null : mb_substr($new, 0, 80)];
    };
    foreach ($body as $key => $value) {
        if (is_array($value)) {
            foreach ($value as $sub => $_) $note("$key.$sub", $before[$key][$sub] ?? null, $after[$key][$sub] ?? null);
        } else {
            $note($key, $before[$key] ?? null, $after[$key] ?? null);
        }
    }
    return $changes;
}
