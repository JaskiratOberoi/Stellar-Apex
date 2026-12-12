<?php
// Portal accounts made from an employee's profile.
//   users.employee_id   the employee this login belongs to (one login each)
//   users.pw_changed_at unix time of the last password change; a token issued
//                       before it stops working, so a reset signs the person out
//   users.created_by    who made the account
//   users.role          gains 'employee': sees their own record and nothing else
//   users.email         may now be empty: an employee without an email address
//                       signs in with their employee code instead
// Additive only; safe to run more than once. The code before this migration
// keeps working on the migrated tables.
return function (PDO $pdo): void {
    $cols = array_column($pdo->query('SHOW COLUMNS FROM users')->fetchAll(), 'Field');
    if (!in_array('employee_id', $cols, true)) {
        $pdo->exec('ALTER TABLE users ADD COLUMN employee_id CHAR(26) NULL');
        $pdo->exec('ALTER TABLE users ADD UNIQUE KEY uq_users_employee (employee_id)');
        $pdo->exec('ALTER TABLE users ADD CONSTRAINT fk_users_employee
                    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL');
    }
    if (!in_array('pw_changed_at', $cols, true)) $pdo->exec('ALTER TABLE users ADD COLUMN pw_changed_at INT UNSIGNED NULL');
    if (!in_array('created_by', $cols, true))    $pdo->exec('ALTER TABLE users ADD COLUMN created_by INT NULL');
    $pdo->exec('ALTER TABLE users MODIFY email VARCHAR(160) NULL');
    $pdo->exec("ALTER TABLE users MODIFY role ENUM('super_admin','entity_admin','entity_hr','viewer','employee') NOT NULL");

    // Last sign-in and the failed sign-in count are read from the audit log.
    $idx = array_column($pdo->query('SHOW INDEX FROM audit_log')->fetchAll(), 'Key_name');
    if (!in_array('ix_audit_user_action', $idx, true)) {
        $pdo->exec('ALTER TABLE audit_log ADD INDEX ix_audit_user_action (user_id, action, created_at)');
    }
};
