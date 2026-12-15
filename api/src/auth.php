<?php
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jwt.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/config.php';

// The role every personal account starts with: the person sees their own
// record and nothing else.
const SELF_ROLE = 'employee';

/** [method, path, segments] of this request, the way index.php routes it. */
function request_route(): array {
    $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?? '/';
    $pos = strpos($uri, '/api');
    $path = '/' . trim($pos !== false ? substr($uri, $pos + 4) : $uri, '/');
    return [$_SERVER['REQUEST_METHOD'] ?? 'GET', $path, $path === '/' ? [] : explode('/', ltrim($path, '/'))];
}

/**
 * An Employee account reaches its own record and nothing else. Every
 * protected route calls require_auth(), so this is the one gate: a route
 * added later stays closed to this role until it is listed here. The handlers
 * for /reference and /employees trim what they send to this role.
 */
function enforce_self_scope(array $user): void {
    [$method, $path, $seg] = request_route();
    $own = $user['employee_id'];
    $allowed =
        ($method === 'GET' && in_array($path, ['/me', '/reference', '/employees'], true)) ||
        ($method === 'POST' && in_array($path, ['/me/password', '/auth/logout'], true)) ||
        ($own && $method === 'GET' && $path === "/employees/$own") ||
        ($own && $method === 'POST' && $path === "/employees/$own/reveal");
    if ($allowed) return;
    // Self-service: the same person may also open and edit their own record and
    // the records of everyone below them in the reporting line, and manage
    // those records' documents.
    $n = count($seg);
    if (self_service_ready() && $n >= 2 && $seg[0] === 'employees' && self_can_reach($user, $seg[1])) {
        $sub = $seg[2] ?? null;
        $reach =
            ($n === 2 && in_array($method, ['GET', 'PUT'], true)) ||
            ($n === 3 && $sub === 'reveal' && $method === 'POST') ||
            ($n === 3 && $sub === 'documents' && in_array($method, ['GET', 'POST'], true)) ||
            ($n === 5 && $sub === 'documents' && $seg[4] === 'file' && $method === 'GET');
        if ($reach) return;
    }
    // Someone else's record reads as missing, like a record in another entity.
    if ($method === 'GET' && count($seg) === 2 && $seg[0] === 'employees') json_error('Not found', 404);
    json_error('Forbidden', 403);
}

/** Self-service editing switches on with its tables (migration 13). */
function self_service_ready(): bool {
    return function_exists('table_exists') && table_exists('employee_documents');
}

/**
 * The records an Employee account may open: its own, then everyone below it
 * in the reporting line (direct reports, their reports, and so on).
 */
function self_reach(array $user): array {
    static $cache = [];
    $own = $user['employee_id'] ?? null;
    if (!$own) return [];
    if (isset($cache[$own])) return $cache[$own];
    $stmt = db()->prepare('SELECT id, reports_to FROM employees WHERE entity_id = ? AND reports_to IS NOT NULL');
    $stmt->execute([$user['entity_id']]);
    $children = [];
    foreach ($stmt->fetchAll() as $r) $children[$r['reports_to']][] = $r['id'];
    $seen = [$own => true];
    $queue = [$own];
    while ($queue) {
        $id = array_shift($queue);
        foreach ($children[$id] ?? [] as $c) {
            if (!isset($seen[$c])) { $seen[$c] = true; $queue[] = $c; }
        }
    }
    return $cache[$own] = array_keys($seen);
}

function self_can_reach(array $user, ?string $employeeId): bool {
    return $employeeId !== null && in_array($employeeId, self_reach($user), true);
}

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
    if ($user['role'] === SELF_ROLE) enforce_self_scope($user);
    return $user;
}

/** The signed-in person as the web app sees them. */
function user_to_api(array $user): array {
    return [
        'name'       => $user['name'],
        'role'       => $user['role'],
        'entity'     => $user['entity_id'],
        'employeeId' => $user['employee_id'] ?? null,
        // Documents and self-service editing are available (migration 13 applied).
        'selfService' => self_service_ready(),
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
