<?php
// Portal accounts: the login an employee signs in to Apex with, made and
// managed from that employee's profile (migration 12).
//
// Who may do what:
//   super_admin   makes and manages Employee, Viewer, HR and Admin accounts
//   entity_admin  makes and manages Employee, Viewer and HR accounts in their own entity
// A new account is an Employee account (own record only) unless a higher role
// is asked for.
//   everyone else nothing here; anyone can change their own password
// Nobody manages their own account from a profile (no self-promotion, no
// locking yourself out): only the password, through /me/password.
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/audit.php';
require_once __DIR__ . '/employees.php';

const ACCOUNT_PASSWORD_MIN = 8;
const LOGIN_FAIL_LIMIT = 8;          // wrong passwords for one account ...
const LOGIN_FAIL_WINDOW_MIN = 15;    // ... inside this many minutes

function account_assignable_roles(array $actor): array {
    return match ($actor['role']) {
        'super_admin'  => [SELF_ROLE, 'viewer', 'entity_hr', 'entity_admin'],
        'entity_admin' => [SELF_ROLE, 'viewer', 'entity_hr'],
        default        => [],
    };
}

/** The account row to sign in with: by email, or by the employee code of the
 *  person the account belongs to. Null when nothing (or more than one) matches. */
function find_login_user(string $ident): ?array {
    $sel = 'SELECT u.*, e.status AS emp_status, e.name AS emp_name, e.code AS emp_code
            FROM users u LEFT JOIN employees e ON e.id = u.employee_id';
    $stmt = db()->prepare("$sel WHERE u.email = ? LIMIT 1");
    $stmt->execute([$ident]);
    if ($row = $stmt->fetch()) return $row;
    if (str_contains($ident, '@')) return null;
    $stmt = db()->prepare("$sel WHERE e.code = ? LIMIT 2");
    $stmt->execute([$ident]);
    $rows = $stmt->fetchAll();
    return count($rows) === 1 ? $rows[0] : null;
}

/** An account can sign in when it is switched on and its employee has not left. */
function account_usable(array $u): bool {
    return (bool) $u['is_active'] && ($u['emp_status'] ?? null) !== 'exited';
}

/** Too many wrong passwords in a row, recently. A good sign-in or an admin's
 *  password reset clears the count. */
function login_throttled(int $userId): bool {
    // By row order, not by clock: several attempts can share one second.
    $stmt = db()->prepare(
        "SELECT COALESCE(MAX(id), 0) AS id FROM audit_log
         WHERE user_id = ? AND action IN ('login', 'account_password_reset_for')"
    );
    $stmt->execute([$userId]);
    $lastGood = (int) $stmt->fetch()['id'];
    $stmt = db()->prepare(
        "SELECT COUNT(*) AS n FROM audit_log
         WHERE user_id = ? AND action = 'login_failed' AND id > ?
           AND created_at > NOW() - INTERVAL " . LOGIN_FAIL_WINDOW_MIN . ' MINUTE'
    );
    $stmt->execute([$userId, $lastGood]);
    return (int) $stmt->fetch()['n'] >= LOGIN_FAIL_LIMIT;
}

/** Error text, or null when the password will do. */
function validate_new_password(string $pw, array $notEqualTo = []): ?string {
    if (mb_strlen($pw) < ACCOUNT_PASSWORD_MIN) return 'The password needs at least ' . ACCOUNT_PASSWORD_MIN . ' characters';
    if (strlen($pw) > 72) return 'The password is too long (72 characters at most)';
    if (trim($pw) !== $pw) return 'The password cannot start or end with a space';
    foreach ($notEqualTo as $v) {
        if ($v !== null && $v !== '' && strcasecmp($pw, (string) $v) === 0) return 'The password cannot be the same as the sign-in name';
    }
    return null;
}

/** Normalised email, '' for none; sends 422/409 and exits when it cannot be used. */
function account_email_or_fail($raw, ?int $exceptUserId = null): string {
    $email = strtolower(trim((string) ($raw ?? '')));
    if ($email === '') return '';
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160) json_error('That is not a valid email address', 422);
    $stmt = db()->prepare('SELECT id FROM users WHERE email = ? AND id <> ?');
    $stmt->execute([$email, $exceptUserId ?? 0]);
    if ($stmt->fetch()) json_error('Another account already signs in with that email address', 409);
    return $email;
}

/** A new password version: later than the last one, even inside one second. */
function next_pw_version(array $userRow): int {
    return max(time(), (int) ($userRow['pw_changed_at'] ?? 0) + 1);
}

function account_of_employee(string $employeeId): ?array {
    $stmt = db()->prepare('SELECT * FROM users WHERE employee_id = ?');
    $stmt->execute([$employeeId]);
    return $stmt->fetch() ?: null;
}

function account_last_login(int $userId): ?string {
    $stmt = db()->prepare("SELECT MAX(created_at) AS at FROM audit_log WHERE user_id = ? AND action = 'login'");
    $stmt->execute([$userId]);
    return $stmt->fetch()['at'] ?? null;
}

/** What the profile shows for one employee: the account (or none), and what
 *  the person looking is allowed to do about it. */
function account_view(array $actor, string $entityId, array $emp): array {
    $roles = account_assignable_roles($actor);
    $u = account_of_employee($emp['id']);
    $account = null;
    if ($u) {
        $self = (int) $u['id'] === (int) $actor['id'];
        $creator = null;
        if ($u['created_by']) {
            $s = db()->prepare('SELECT name FROM users WHERE id = ?');
            $s->execute([$u['created_by']]);
            $creator = $s->fetch()['name'] ?? null;
        }
        $account = [
            'id'          => (int) $u['id'],
            'email'       => $u['email'],
            'role'        => $u['role'],
            'isActive'    => (bool) $u['is_active'],
            'createdAt'   => $u['created_at'],
            'createdBy'   => $creator,
            'lastLoginAt' => account_last_login((int) $u['id']),
            'isSelf'      => $self,
            // Not your own, and not above what you may hand out.
            'manageable'  => !$self && in_array($u['role'], $roles, true),
        ];
    }
    // Accounts that exist but belong to no employee yet (the first admins were
    // made by hand): they can be attached instead of making a second login.
    $unlinked = [];
    if (!$u && $roles) {
        $in = implode(',', array_fill(0, count($roles), '?'));
        $stmt = db()->prepare("SELECT id, name, email, role FROM users
                               WHERE employee_id IS NULL AND entity_id = ? AND is_active = 1 AND id <> ? AND role IN ($in)
                               ORDER BY name");
        $stmt->execute(array_merge([$entityId, (int) $actor['id']], $roles));
        foreach ($stmt->fetchAll() as $r) {
            $unlinked[] = ['id' => (int) $r['id'], 'name' => $r['name'], 'email' => $r['email'], 'role' => $r['role']];
        }
    }
    return [
        'account'        => $account,
        'employee'       => ['id' => $emp['id'], 'code' => $emp['code'], 'name' => $emp['name'], 'status' => $emp['status']],
        'suggestedEmail' => strtolower(trim((string) ($emp['email'] ?: ($emp['personal_email'] ?? '')))),
        'roles'          => $roles,
        'unlinked'       => $unlinked,
    ];
}

function route_accounts(string $method, string $path, array $segments): void {
    /* ---- anyone: change your own password ---- */
    if ($method === 'POST' && $path === '/me/password') {
        $user = require_auth();
        $b = json_body();
        $stmt = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
        $stmt->execute([$user['id']]);
        if (!password_verify((string) ($b['current'] ?? ''), $stmt->fetch()['password_hash'])) {
            json_error('The current password is not right', 422);
        }
        $new = (string) ($b['password'] ?? '');
        if ($err = validate_new_password($new, [$user['email'], $user['emp_code'] ?? null])) json_error($err, 422);
        if (hash_equals((string) ($b['current'] ?? ''), $new)) json_error('The new password is the same as the current one', 422);
        $user['pw_changed_at'] = next_pw_version($user);
        db()->prepare('UPDATE users SET password_hash = ?, pw_changed_at = ? WHERE id = ?')
            ->execute([password_hash($new, PASSWORD_BCRYPT), $user['pw_changed_at'], $user['id']]);
        audit((int) $user['id'], $user['entity_id'], $user['employee_id'] ?? null, 'password_change');
        // Every other session of this account ends; this one carries on.
        json_response(['ok' => true, 'token' => issue_token($user)]);
    }

    /* ---- /employees/{id}/account ---- */
    if (count($segments) !== 3 || $segments[0] !== 'employees' || $segments[2] !== 'account') return;
    if (!in_array($method, ['GET', 'POST', 'PUT'], true)) return;

    $actor = require_auth();
    require_role($actor, 'super_admin', 'entity_admin');
    $entityId = resolve_entity($actor);
    $emp = get_row($entityId, $segments[1]);
    if (!$emp) json_error('Not found', 404);
    $roles = account_assignable_roles($actor);

    if ($method === 'GET') json_response(account_view($actor, $entityId, $emp));

    $b = json_body();

    if ($method === 'POST') {
        if ($emp['status'] === 'exited') json_error('This employee has left, so they cannot be given an account', 422);
        if (account_of_employee($emp['id'])) json_error('This employee already has an account', 409);

        /* Attach an account that already exists. */
        if (isset($b['linkUserId'])) {
            $in = implode(',', array_fill(0, count($roles), '?'));
            $stmt = db()->prepare("SELECT id, role FROM users
                                   WHERE id = ? AND employee_id IS NULL AND entity_id = ? AND id <> ? AND role IN ($in)");
            $stmt->execute(array_merge([(int) $b['linkUserId'], $entityId, (int) $actor['id']], $roles));
            $u = $stmt->fetch();
            if (!$u) json_error('That account cannot be attached to this employee', 422);
            db()->prepare('UPDATE users SET employee_id = ? WHERE id = ?')->execute([$emp['id'], $u['id']]);
            audit((int) $actor['id'], $entityId, $emp['id'], 'account_link', null, ['account' => (int) $u['id'], 'role' => $u['role']]);
            json_response(account_view($actor, $entityId, $emp), 201);
        }

        $role = (string) ($b['role'] ?? SELF_ROLE);
        if (!in_array($role, $roles, true)) json_error('You cannot give that role', 403);
        $email = account_email_or_fail($b['email'] ?? '');
        $pw = (string) ($b['password'] ?? '');
        if ($err = validate_new_password($pw, [$email, $emp['code']])) json_error($err, 422);
        try {
            db()->prepare(
                'INSERT INTO users (email, password_hash, name, role, entity_id, is_active, employee_id, created_by)
                 VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
            )->execute([$email ?: null, password_hash($pw, PASSWORD_BCRYPT), $emp['name'], $role, $entityId, $emp['id'], (int) $actor['id']]);
        } catch (PDOException $e) {
            if ($e->getCode() === '23000') json_error('This employee already has an account, or that email is taken', 409);
            throw $e;
        }
        audit((int) $actor['id'], $entityId, $emp['id'], 'account_create', null, ['role' => $role, 'email' => $email ?: null]);
        json_response(account_view($actor, $entityId, $emp), 201);
    }

    /* PUT: role, email, on/off, a new password: any of them. */
    $u = account_of_employee($emp['id']);
    if (!$u) json_error('This employee has no account yet', 404);
    if ((int) $u['id'] === (int) $actor['id']) {
        json_error('This is your own account. Change your password from the menu; someone else has to change the rest.', 403);
    }
    if (!in_array($u['role'], $roles, true)) json_error('Only a Super Admin can change an Admin’s account', 403);

    $set = [];
    $args = [];
    $log = [];
    if (array_key_exists('role', $b) && $b['role'] !== $u['role']) {
        if (!in_array($b['role'], $roles, true)) json_error('You cannot give that role', 403);
        $set[] = 'role = ?'; $args[] = $b['role'];
        $log[] = ['account_role', ['from' => $u['role'], 'to' => $b['role']]];
    }
    if (array_key_exists('email', $b)) {
        $email = account_email_or_fail($b['email'], (int) $u['id']);
        if ($email !== (string) $u['email']) {
            $set[] = 'email = ?'; $args[] = $email ?: null;
            $log[] = ['account_email', ['to' => $email ?: null]];
        }
    }
    if (array_key_exists('isActive', $b) && (bool) $b['isActive'] !== (bool) $u['is_active']) {
        if ($b['isActive'] && $emp['status'] === 'exited') json_error('This employee has left, so the account stays off', 422);
        $set[] = 'is_active = ?'; $args[] = $b['isActive'] ? 1 : 0;
        $log[] = [$b['isActive'] ? 'account_enable' : 'account_disable', null];
    }
    if (isset($b['password']) && $b['password'] !== '') {
        $pw = (string) $b['password'];
        $emailNow = array_key_exists('email', $b) ? strtolower(trim((string) $b['email'])) : $u['email'];
        if ($err = validate_new_password($pw, [$emailNow, $emp['code']])) json_error($err, 422);
        $set[] = 'password_hash = ?'; $args[] = password_hash($pw, PASSWORD_BCRYPT);
        $set[] = 'pw_changed_at = ?'; $args[] = next_pw_version($u);
        $log[] = ['account_password_reset', null];
    }
    if ($set) {
        $args[] = (int) $u['id'];
        db()->prepare('UPDATE users SET ' . implode(', ', $set) . ' WHERE id = ?')->execute($args);
        foreach ($log as [$action, $detail]) {
            audit((int) $actor['id'], $entityId, $emp['id'], $action, null, array_merge(['account' => (int) $u['id']], $detail ?? []));
            if ($action === 'account_password_reset') audit((int) $u['id'], $entityId, $emp['id'], 'account_password_reset_for', null, ['by' => (int) $actor['id']]);
        }
    }
    json_response(account_view($actor, $entityId, $emp));
}
