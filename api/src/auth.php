<?php
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jwt.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/config.php';

function issue_token(array $user): string {
    $c = app_config();
    return jwt_sign([
        'uid'    => (int) $user['id'],
        'role'   => $user['role'],
        'entity' => $user['entity_id'],
        // Password version: the token dies when the password changes.
        'pv'     => (int) ($user['pw_changed_at'] ?? 0),
        'iat'    => time(),
        'exp'    => time() + $c['jwt_ttl'],
    ], $c['jwt_secret']);
}

// Returns the authenticated user row, or sends 401 and exits.
// A session ends when the account is switched off, when its employee leaves,
// or when its password changes (the token carries the password version).
function require_auth(): array {
    $header = request_header('Authorization') ?? '';
    if (stripos($header, 'Bearer ') !== 0) json_error('Missing token', 401);
    $token = substr($header, 7);
    $payload = jwt_verify($token, app_config()['jwt_secret']);
    if (!$payload) json_error('Invalid or expired token', 401);

    $stmt = db()->prepare(
        'SELECT u.id, u.email, u.name, u.role, u.entity_id, u.is_active, u.employee_id, u.pw_changed_at,
                e.status AS emp_status, e.code AS emp_code
         FROM users u LEFT JOIN employees e ON e.id = u.employee_id
         WHERE u.id = ?'
    );
    $stmt->execute([$payload['uid']]);
    $user = $stmt->fetch();
    if (!$user || !$user['is_active'] || $user['emp_status'] === 'exited') json_error('Invalid session', 401);
    if ((int) ($payload['pv'] ?? 0) !== (int) ($user['pw_changed_at'] ?? 0)) json_error('Invalid session', 401);
    return $user;
}

/** The signed-in person as the web app sees them. */
function user_to_api(array $user): array {
    return [
        'name'       => $user['name'],
        'role'       => $user['role'],
        'entity'     => $user['entity_id'],
        'employeeId' => $user['employee_id'] ?? null,
    ];
}

function require_role(array $user, string ...$roles): void {
    if (!in_array($user['role'], $roles, true)) json_error('Forbidden', 403);
}

/**
 * The tenant key for this request — the ONLY place entity scope is decided.
 *  - entity_admin / entity_hr / viewer: their own entity, always (client can't
 *    override; the X-Entity header is ignored for them).
 *  - super_admin: must name an entity via X-Entity (validated).
 * Sends an error + exits if scope can't be resolved.
 */
function resolve_entity(array $user): string {
    if ($user['role'] === 'super_admin') {
        $chosen = request_header('X-Entity');
        if (!$chosen) json_error('super_admin must select an entity (X-Entity header)', 400);
        $stmt = db()->prepare('SELECT id FROM entities WHERE id = ?');
        $stmt->execute([$chosen]);
        if (!$stmt->fetch()) json_error('Unknown entity', 400);
        return $chosen;
    }
    return $user['entity_id'];
}
