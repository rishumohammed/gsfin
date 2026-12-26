-- 091_legacy_certificate_metadata.sql
-- Add optional qualification_number, cpd_points, and certificate_accent_color overrides to legacy_certificates

CREATE TABLE IF NOT EXISTS legacy_certificates (
  id CHAR(36) PRIMARY KEY,
  certificate_id VARCHAR(120) UNIQUE NOT NULL,
  student_name VARCHAR(255) NOT NULL,
  qualification VARCHAR(500) NOT NULL,
  score VARCHAR(50) NULL,
  center_name VARCHAR(255) DEFAULT 'GSFIN Legacy Registry',
  issued_at DATE NULL,
  status ENUM('active', 'revoked') DEFAULT 'active',
  imported_by CHAR(36) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_legacy_cert_status (certificate_id, status),
  INDEX idx_legacy_student_name (student_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE legacy_certificates ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE legacy_certificates ADD COLUMN cpd_points INT NULL;
ALTER TABLE legacy_certificates ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

