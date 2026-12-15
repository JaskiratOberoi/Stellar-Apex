<?php
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/audit.php';
require_once __DIR__ . '/org.php';

/* Employee documents (migration 13).
 *   GET  /employees/:id/documents               list, newest first
 *   POST /employees/:id/documents               upload (multipart: type, file, reason, title?, replaces?)
 *   GET  /employees/:id/documents/:docId/file   the file itself
 * Staff reach any record in their entity. An Employee account reaches its own
 * record and its team's (decided in require_auth()) and must give a reason.
 * Nothing is deleted: a replaced document is kept and marked not current. */

// id => [label, holds several at once]
const DOC_TYPES = [
    'photo'       => ['Passport photo', false],
    'aadhaar'     => ['Aadhaar card', false],
    'pan'         => ['PAN card', false],
    'bank'        => ['Cancelled cheque / passbook', false],
    'edu'         => ['Educational certificates', true],
    'reg'         => ['Registration certificates', true],
    'experience'  => ['Experience / relieving letters', true],
    'salary_slip' => ['Salary slips (previous employer)', true],
    'offer'       => ['Offer letter', false],
    'appointment' => ['Signed appointment letter', false],
    'other'       => ['Other', true],
];
const DOC_MAX_BYTES = 5 * 1024 * 1024;
const DOC_MIMES = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'application/pdf' => 'pdf'];
const REASON_MIN = 5;
const REASON_MAX = 255;

function docs_dir(): string {
    $dir = uploads_dir() . '/docs';
    if (!is_dir($dir)) @mkdir($dir, 0770, true);
    return $dir;
}

/** One line of reasoning, tidied. */
function clean_reason($raw): string {
    return mb_substr(trim(preg_replace('/\s+/u', ' ', (string) $raw)), 0, REASON_MAX);
}

/** How the signed-in person relates to a record: self | manager | staff. */
function actor_relation(array $user, string $employeeId): string {
    if ($user['role'] !== SELF_ROLE) return 'staff';
    return $user['employee_id'] === $employeeId ? 'self' : 'manager';
}

function doc_to_api(array $r): array {
    return [
        'id'         => $r['id'],
        'type'       => $r['doc_type'],
        'title'      => $r['title'],
        'name'       => $r['original_name'],
        'mime'       => $r['mime'],
        'size'       => (int) $r['size_bytes'],
        'reason'     => $r['reason'],
        'current'    => (bool) $r['is_current'],
        'uploadedBy' => $r['uploader_name'] ?? null,
        'uploadedAt' => $r['created_at'],
    ];
}

function list_documents(string $entityId, string $employeeId): array {
    $stmt = db()->prepare(
        'SELECT d.*, u.name AS uploader_name FROM employee_documents d
           LEFT JOIN users u ON u.id = d.uploaded_by
          WHERE d.entity_id = ? AND d.employee_id = ?
          ORDER BY d.created_at DESC, d.id DESC'
    );
    $stmt->execute([$entityId, $employeeId]);
    return array_map('doc_to_api', $stmt->fetchAll());
}

function route_documents(string $method, string $path, array $segments): void {
    if (count($segments) < 3 || $segments[0] !== 'employees' || $segments[2] !== 'documents') return;
    $user = require_auth();
    $selfRole = $user['role'] === SELF_ROLE;
    if (!$selfRole) require_role($user, 'super_admin', 'entity_admin', 'entity_hr', 'viewer');
    require_tables('employee_documents');
    $entityId = resolve_entity($user);
    $employeeId = $segments[1];
    $pdo = db();
    $stmt = $pdo->prepare('SELECT id FROM employees WHERE id = ? AND entity_id = ?');
    $stmt->execute([$employeeId, $entityId]);
    if (!$stmt->fetch()) json_error('Not found', 404);
    $uid = (int) $user['id'];

    if (count($segments) === 3 && $method === 'GET') {
        $types = [];
        foreach (DOC_TYPES as $id => [$label, $many]) $types[] = ['id' => $id, 'label' => $label, 'multiple' => $many];
        json_response(['types' => $types, 'maxBytes' => DOC_MAX_BYTES, 'documents' => list_documents($entityId, $employeeId)]);
    }

    if (count($segments) === 3 && $method === 'POST') {
        if (!$selfRole) require_role($user, 'super_admin', 'entity_admin', 'entity_hr');
        $type = (string) ($_POST['type'] ?? '');
        if (!isset(DOC_TYPES[$type])) json_error('Choose what kind of document this is', 422);
        $reason = clean_reason($_POST['reason'] ?? '');
        if ($selfRole && mb_strlen($reason) < REASON_MIN) json_error('Give a reason for this upload (at least ' . REASON_MIN . ' characters)', 422);
        $title = mb_substr(trim(preg_replace('/\s+/u', ' ', (string) ($_POST['title'] ?? ''))), 0, 120);

        $file = $_FILES['file'] ?? null;
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            $tooBig = in_array($file['error'] ?? 0, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);
            json_error($tooBig ? 'That file is too large (max 5 MB)' : 'Choose a file to upload', 422);
        }
        if ($file['size'] > DOC_MAX_BYTES) json_error('That file is too large (max 5 MB)', 422);
        if ($file['size'] < 1) json_error('That file is empty', 422);
        // Never trust the client's filename or MIME type.
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        $ext = DOC_MIMES[$mime] ?? null;
        if (!$ext) json_error('The file must be a JPEG, PNG or WebP image, or a PDF', 422);

        // What this upload replaces: the current one for a single-copy type, or the named one.
        $replaces = null;
        if (!DOC_TYPES[$type][1]) {
            $s = $pdo->prepare('SELECT id FROM employee_documents WHERE employee_id = ? AND doc_type = ? AND is_current = 1 ORDER BY created_at DESC LIMIT 1');
            $s->execute([$employeeId, $type]);
            $replaces = $s->fetchColumn() ?: null;
        } elseif (!empty($_POST['replaces'])) {
            $s = $pdo->prepare('SELECT id FROM employee_documents WHERE id = ? AND employee_id = ? AND doc_type = ? AND is_current = 1');
            $s->execute([(string) $_POST['replaces'], $employeeId, $type]);
            $replaces = $s->fetchColumn() ?: null;
            if (!$replaces) json_error('The document to replace was not found', 404);
        }

        $id = ulid();
        $stored = $id . '.' . $ext;
        if (!move_uploaded_file($file['tmp_name'], docs_dir() . '/' . $stored)) json_error('Could not store the file', 500);
        $original = mb_substr(basename(preg_replace('/[\x00-\x1F\x7F]/', '', (string) ($file['name'] ?? ''))), 0, 160);
        try {
            $pdo->beginTransaction();
            $pdo->prepare(
                'INSERT INTO employee_documents (id, entity_id, employee_id, doc_type, title, file, original_name, mime, size_bytes, reason, uploaded_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )->execute([$id, $entityId, $employeeId, $type, $title ?: null, $stored, $original ?: null, $mime, (int) $file['size'], $reason ?: null, $uid]);
            if ($replaces && DOC_TYPES[$type][1]) {
                $pdo->prepare('UPDATE employee_documents SET is_current = 0, replaced_by = ? WHERE id = ?')->execute([$id, $replaces]);
            } elseif ($replaces) {
                // Single-copy type: everything current before this one steps down.
                $pdo->prepare('UPDATE employee_documents SET is_current = 0, replaced_by = ? WHERE employee_id = ? AND doc_type = ? AND is_current = 1 AND id <> ?')
                    ->execute([$id, $employeeId, $type, $id]);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            @unlink(docs_dir() . '/' . $stored);
            throw $e;
        }
        audit($uid, $entityId, $employeeId, $replaces ? 'document_replace' : 'document_upload', $type, array_filter([
            'document' => $id, 'title' => $title ?: null, 'file' => $original ?: null, 'replaced' => $replaces,
            'reason' => $reason ?: null, 'by' => actor_relation($user, $employeeId),
        ], fn ($v) => $v !== null));
        json_response(['documents' => list_documents($entityId, $employeeId)], 201);
    }

    if (count($segments) === 5 && $segments[4] === 'file' && $method === 'GET') {
        $s = $pdo->prepare('SELECT * FROM employee_documents WHERE id = ? AND employee_id = ? AND entity_id = ?');
        $s->execute([$segments[3], $employeeId, $entityId]);
        $doc = $s->fetch();
        if (!$doc) json_error('Not found', 404);
        $full = docs_dir() . '/' . basename($doc['file']); // basename: no traversal
        if (!is_file($full)) json_error('Not found', 404);
        audit($uid, $entityId, $employeeId, 'document_view', $doc['doc_type'], ['document' => $doc['id'], 'by' => actor_relation($user, $employeeId)]);
        $name = preg_replace('/[^A-Za-z0-9._ -]/', '_', $doc['original_name'] ?: ($doc['doc_type'] . '.' . pathinfo($full, PATHINFO_EXTENSION)));
        header('Content-Type: ' . $doc['mime']);
        header('Content-Length: ' . filesize($full));
        header('Content-Disposition: inline; filename="' . $name . '"');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, no-store');
        readfile($full);
        exit;
    }

    json_error('Not found', 404);
}
