-- 088_legacy_certificates.sql
-- Isolated legacy/old certificates table for bulk import and public verification only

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

