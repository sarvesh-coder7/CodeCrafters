-- BriefReady Initial Production MySQL Schema (InnoDB, utf8mb4)
-- Safe and idempotent: uses CREATE TABLE IF NOT EXISTS and never drops tables.

CREATE TABLE IF NOT EXISTS profiles (
    id VARCHAR(64) NOT NULL,
    email VARCHAR(255) NOT NULL DEFAULT '',
    full_name VARCHAR(120) NOT NULL DEFAULT '',
    phone VARCHAR(40) NOT NULL DEFAULT '',
    dob VARCHAR(40) NOT NULL DEFAULT '',
    gender VARCHAR(40) NOT NULL DEFAULT '',
    college VARCHAR(160) NOT NULL DEFAULT '',
    department VARCHAR(160) NOT NULL DEFAULT '',
    year_of_study VARCHAR(80) NOT NULL DEFAULT '',
    address TEXT NULL,
    photo LONGTEXT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    INDEX idx_profiles_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS otp_challenges (
    id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    email VARCHAR(255) NOT NULL,
    purpose ENUM('registration', 'login') NOT NULL,
    otp_salt VARCHAR(64) NOT NULL,
    otp_hash VARCHAR(128) NOT NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    max_attempts INT UNSIGNED NOT NULL DEFAULT 5,
    expires_at BIGINT UNSIGNED NOT NULL,
    last_sent_at BIGINT UNSIGNED NOT NULL,
    sealed_session TEXT NOT NULL,
    invalidated TINYINT(1) NOT NULL DEFAULT 0,
    consumed_at BIGINT UNSIGNED NULL DEFAULT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (id),
    INDEX idx_otp_email_purpose_created (email, purpose, created_at),
    INDEX idx_otp_user_id (user_id),
    INDEX idx_otp_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_conversations (
    id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    title VARCHAR(120) NOT NULL DEFAULT 'New Chat',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    INDEX idx_chat_conv_user_updated (user_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_messages (
    id CHAR(36) NOT NULL,
    conversation_id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    role ENUM('user', 'assistant') NOT NULL,
    content LONGTEXT NOT NULL,
    attachment_names JSON NULL,
    analysis_id CHAR(36) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    INDEX idx_chat_messages_conv_created (conversation_id, created_at),
    INDEX idx_chat_messages_user (user_id),
    INDEX idx_chat_messages_analysis (analysis_id),
    CONSTRAINT fk_chat_messages_conversation
        FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS brief_analyses (
    id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    conversation_id CHAR(36) NULL DEFAULT NULL,
    project_title VARCHAR(255) NOT NULL,
    conversation_preview TEXT NOT NULL,
    attachment_names JSON NOT NULL,
    original_snapshot JSON NULL,
    result_json JSON NOT NULL,
    brief_edited TINYINT(1) NOT NULL DEFAULT 0,
    provider_used VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    INDEX idx_brief_analyses_user_created (user_id, created_at),
    INDEX idx_brief_analyses_conversation (conversation_id),
    CONSTRAINT fk_brief_analyses_conversation
        FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS checklist_items (
    id VARCHAR(64) NOT NULL,
    analysis_id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    category ENUM('deliverable', 'pending_decision', 'missing_requirement') NOT NULL DEFAULT 'deliverable',
    priority ENUM('high', 'medium', 'low') NOT NULL DEFAULT 'medium',
    status ENUM('pending', 'in_progress', 'completed') NOT NULL DEFAULT 'pending',
    source_requirement_id VARCHAR(64) NULL DEFAULT NULL,
    reason VARCHAR(500) NOT NULL DEFAULT '',
    is_manual TINYINT(1) NOT NULL DEFAULT 0,
    is_new TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (analysis_id, id),
    INDEX idx_checklist_user (user_id),
    INDEX idx_checklist_analysis_sort (analysis_id, sort_order),
    CONSTRAINT fk_checklist_items_analysis
        FOREIGN KEY (analysis_id) REFERENCES brief_analyses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS analysis_idempotency (
    id CHAR(36) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    request_fingerprint VARCHAR(128) NOT NULL,
    status ENUM('in_progress', 'completed') NOT NULL,
    response_json JSON NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    updated_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_analysis_idem_user_key (user_id, idempotency_key),
    INDEX idx_analysis_idem_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
