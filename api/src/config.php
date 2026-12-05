<?php
// Config loader. Resolution order per key:
//   1. api/config.php   (hand-created on Hostinger; returns an overrides array)
//   2. environment vars (set by docker-compose in local dev)
//   3. built-in dev defaults
// So the SAME code runs on Hostinger (config.php) and in Docker (env) unchanged.

// One entity's mailbox settings from MAIL_<CODE>_* environment variables.
// docker-compose passes unset variables as empty strings, so empty counts as unset.
function mail_env(string $code, string $defaultUser, string $defaultName, string $defaultHost = 'smtp.hostinger.com'): array {
    $env = function (string $k, $default = null) use ($code) {
        $v = getenv("MAIL_{$code}_$k");
        return ($v !== false && $v !== '') ? $v : $default;
    };
    return [
        'host'      => $env('HOST', $defaultHost),
        'port'      => (int) $env('PORT', 465),
        'secure'    => $env('SECURE'),   // ssl | tls | none; default follows the port (465 ssl, else tls)
        'user'      => $env('USER', $defaultUser),
        'pass'      => $env('PASSWORD', ''),
        'from_name' => $env('FROM_NAME', $defaultName),
        'reply_to'  => $env('REPLY_TO'),
        'no_reply'  => $env('NO_REPLY'), // 1 | 0; default: guessed from the address (no-reply@… is unattended)
    ];
}

function app_config(): array {
    static $cfg = null;
    if ($cfg !== null) return $cfg;

    $overridesFile = __DIR__ . '/../config.php';
    $overrides = is_file($overridesFile) ? (require $overridesFile) : [];

    $env = function (string $k, $default = null) {
        $v = getenv($k);
        return $v !== false ? $v : $default;
    };

    $defaults = [
        'db_host'     => $env('DB_HOST', 'localhost'),
        'db_port'     => (int) $env('DB_PORT', 3306),
        'db_name'     => $env('DB_NAME', 'stellar_apex'),
        'db_user'     => $env('DB_USER', 'apex'),
        'db_pass'     => $env('DB_PASSWORD', 'apexpass'),
        // Secrets — override in production.
        'jwt_secret'  => $env('JWT_SECRET', 'dev-only-change-me-jwt-secret'),
        'jwt_ttl'     => (int) $env('JWT_TTL', 28800), // seconds (8h)
        // 32-byte AES key as 64 hex chars. Generate: openssl rand -hex 32
        'enc_key_hex' => $env('ENC_KEY', '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0'),
        // Onboarding photo storage — MUST be outside the web root. Docker sets
        // UPLOADS_DIR=/var/uploads; the fallback suits a Hostinger-style layout
        // (one level above public_html/.../api).
        'uploads_dir' => $env('UPLOADS_DIR', __DIR__ . '/../../uploads'),
        // Public address of the web app, used for links in emails. Falls back
        // to the first CORS_ORIGIN (the frontend origin in a cross-origin deploy).
        'app_url'     => rtrim($env('APP_URL', trim(explode(',', (string) $env('CORS_ORIGIN', ''))[0])), '/'),
        // Outgoing email, one mailbox per entity (see src/mail.php). An entity
        // is switched on by giving it a password: MAIL_ARES_PASSWORD, MAIL_NOBLE_PASSWORD.
        'mail' => [
            'ares'  => mail_env('ARES', 'no-reply@ares-labs.com', 'Ares Labs'),
            // genomicslab.in mail is on GoDaddy (MX and SPF point at secureserver.net).
            'noble' => mail_env('NOBLE', 'accounts@genomicslab.in', 'Noble Diagnostics', 'smtpout.secureserver.net'),
        ],
    ];

    $cfg = array_merge($defaults, $overrides);
    return $cfg;
}

// Reference data validated on write (mirrors src/data/seed.js).
const DEPARTMENTS = [
    'Lab Operations', 'Phlebotomy', 'Pathology', 'Radiology', 'Front Office',
    'Customer Support', 'Sales & Marketing', 'Finance & Accounts',
    'Human Resources', 'IT & Systems', 'Logistics', 'Admin & Facilities',
];
const STATUSES = ['probation', 'active', 'notice', 'exited'];
