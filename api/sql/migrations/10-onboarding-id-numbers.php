<?php
// Aadhaar and PAN numbers typed into the onboarding form, as an alternative
// to (or alongside) the document photos. Stored encrypted, exactly like the
// same fields on employees. Additive only; safe to run more than once.
return function (PDO $pdo): void {
    $cols = array_column($pdo->query('SHOW COLUMNS FROM onboarding_submissions')->fetchAll(), 'Field');
    foreach (['aadhaar_enc', 'pan_enc'] as $col) {
        if (!in_array($col, $cols, true)) $pdo->exec("ALTER TABLE onboarding_submissions ADD COLUMN $col VARBINARY(255) NULL");
    }
};
