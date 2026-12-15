<?php
// Documents uploaded to an employee's record (photo, ID cards, certificates,
// letters). The files live outside the web root, under uploads_dir()/docs,
// and are only ever served through the auth-gated document route.
// A replaced document is kept and marked is_current = 0, so the history
// stays readable from the audit trail.
// Additive only; safe to run more than once.
return function (PDO $pdo): void {
    $pdo->exec('CREATE TABLE IF NOT EXISTS employee_documents (
        id            CHAR(26)     PRIMARY KEY,
        entity_id     VARCHAR(16)  NOT NULL,
        employee_id   CHAR(26)     NOT NULL,
        doc_type      VARCHAR(32)  NOT NULL,
        title         VARCHAR(120) NULL,                 -- what it is, for types that hold several
        file          VARCHAR(80)  NOT NULL,             -- stored name under uploads_dir()/docs
        original_name VARCHAR(160) NULL,
        mime          VARCHAR(64)  NOT NULL,
        size_bytes    INT UNSIGNED NOT NULL,
        reason        VARCHAR(255) NULL,                 -- the uploader\'s reason
        uploaded_by   INT          NULL,
        is_current    TINYINT(1)   NOT NULL DEFAULT 1,
        replaced_by   CHAR(26)     NULL,
        created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
        INDEX ix_docs_employee (employee_id, doc_type, is_current),
        CONSTRAINT fk_docs_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    )');
};
