<?php
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/http.php';

// Append-only audit. `detail` must never contain full sensitive values.
function audit(?int $userId, ?string $entityId, ?string $employeeId, string $action, ?string $field = null, ?array $detail = null): void {
    try {
        $stmt = db()->prepare(
            'INSERT INTO audit_log (user_id, entity_id, employee_id, action, field, detail, ip)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $userId, $entityId, $employeeId, $action, $field,
            $detail !== null ? json_encode($detail) : null,
            client_ip(),
        ]);
    } catch (Throwable $e) {
        error_log('[audit] failed: ' . $e->getMessage());
    }
}

/* ---------- audit trail (Super Admin only) ----------
 * GET /audit?page=&per=&entity=&action=&q=&from=&to=
 *   q matches the actor's name / sign-in email or the employee's name / code.
 * Every other role, including an entity Admin, gets 403. */
function route_audit(string $method, string $path, array $segments): void {
    if ($path !== '/audit' || $method !== 'GET') return;
    $user = require_auth();
    require_role($user, 'super_admin');

    $where = []; $params = [];
    $entity = trim((string) ($_GET['entity'] ?? ''));
    if ($entity !== '') { $where[] = 'a.entity_id = ?'; $params[] = $entity; }
    $action = trim((string) ($_GET['action'] ?? ''));
    if ($action !== '') { $where[] = 'a.action = ?'; $params[] = $action; }
    foreach (['from' => '>=', 'to' => '<'] as $k => $op) {
        $d = (string) ($_GET[$k] ?? '');
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)) {
            $where[] = "a.created_at $op " . ($k === 'to' ? 'DATE_ADD(?, INTERVAL 1 DAY)' : '?');
            $params[] = $d;
        }
    }
    $q = trim((string) ($_GET['q'] ?? ''));
    if ($q !== '') {
        $where[] = '(u.name LIKE ? OR u.email LIKE ? OR e.name LIKE ? OR e.code LIKE ?)';
        $like = '%' . $q . '%';
        array_push($params, $like, $like, $like, $like);
    }
    $sqlWhere = $where ? 'WHERE ' . implode(' AND ', $where) : '';
    $from = 'FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN employees e ON e.id = a.employee_id';

    $per = max(10, min(200, (int) ($_GET['per'] ?? 50)));
    $page = max(1, (int) ($_GET['page'] ?? 1));
    $count = db()->prepare("SELECT COUNT(*) $from $sqlWhere");
    $count->execute($params);
    $total = (int) $count->fetchColumn();

    $stmt = db()->prepare(
        "SELECT a.id, a.created_at, a.action, a.field, a.detail, a.ip, a.entity_id,
                u.name AS actor_name, u.email AS actor_email, u.role AS actor_role,
                e.id AS emp_id, e.code AS emp_code, e.name AS emp_name
         $from $sqlWhere ORDER BY a.id DESC LIMIT $per OFFSET " . (($page - 1) * $per)
    );
    $stmt->execute($params);
    $rows = array_map(fn ($r) => [
        'id'       => (int) $r['id'],
        'at'       => $r['created_at'],
        'action'   => $r['action'],
        'field'    => $r['field'],
        'detail'   => $r['detail'] !== null ? json_decode($r['detail'], true) : null,
        'ip'       => $r['ip'],
        'entity'   => $r['entity_id'],
        'actor'    => $r['actor_name'] !== null || $r['actor_email'] !== null
            ? ['name' => $r['actor_name'], 'email' => $r['actor_email'], 'role' => $r['actor_role']] : null,
        'employee' => $r['emp_id'] ? ['id' => $r['emp_id'], 'code' => $r['emp_code'], 'name' => $r['emp_name']] : null,
    ], $stmt->fetchAll());

    $actions = array_column(db()->query('SELECT DISTINCT action FROM audit_log ORDER BY action')->fetchAll(), 'action');
    json_response(['rows' => $rows, 'total' => $total, 'page' => $page, 'per' => $per, 'actions' => $actions]);
}
