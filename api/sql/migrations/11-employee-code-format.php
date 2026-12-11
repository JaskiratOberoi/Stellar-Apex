<?php
// Noble employee codes move from NBL-0001 to NBL11001: the same running
// number on a base of 11000, no separator (see employee_code() in
// src/employees.php). Rewrites codes still in the old form, and the code
// snapshot on payroll lines. Safe to run more than once: a code already in
// the new form no longer matches the pattern.
return function (PDO $pdo): void {
    $pdo->exec(
        "UPDATE employees
            SET code = CONCAT('NBL', 11000 + CAST(SUBSTRING(code, 5) AS UNSIGNED))
          WHERE entity_id = 'noble' AND code REGEXP '^NBL-[0-9]+$'"
    );
    $hasLines = $pdo->query("SHOW TABLES LIKE 'payroll_lines'")->fetch();
    if ($hasLines) {
        $pdo->exec(
            "UPDATE payroll_lines l JOIN payroll_runs r ON r.id = l.run_id
                SET l.emp_code = CONCAT('NBL', 11000 + CAST(SUBSTRING(l.emp_code, 5) AS UNSIGNED))
              WHERE r.entity_id = 'noble' AND l.emp_code REGEXP '^NBL-[0-9]+$'"
        );
    }
};
