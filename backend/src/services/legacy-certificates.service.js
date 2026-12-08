import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';

let tableEnsured = false;

/**
 * Idempotently ensure legacy_certificates table exists.
 */
export async function ensureLegacyCertificatesTable() {
  if (tableEnsured) return;
  await pool.query(`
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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  tableEnsured = true;
}

/**
 * Bulk import legacy certificate records without touching students/batches/exams.
 * @param {Array<Object>} rows
 * @param {'skip'|'update'} duplicateMode
 * @param {string|null} importedBy
 */
export async function bulkImportLegacyCertificates(rows = [], duplicateMode = 'skip', importedBy = null) {
  await ensureLegacyCertificatesTable();

  const summary = {
    totalReceived: rows.length,
    inserted: 0,
    updated: 0,
    skipped: 0,
    errors: []
  };

  if (!Array.isArray(rows) || rows.length === 0) {
    return summary;
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i] || {};
      const studentName = String(raw.student_name ?? raw.studentName ?? '').trim();
      const qualification = String(raw.qualification ?? '').trim();
      const certificateId = String(raw.certificate_id ?? raw.certificateId ?? '').trim();
      const scoreRaw = raw.score !== undefined && raw.score !== null ? String(raw.score).trim() : '';
      const score = scoreRaw !== '' ? scoreRaw.slice(0, 50) : null;
      const centerName = raw.center_name ? String(raw.center_name).trim().slice(0, 255) : 'GSFIN Legacy Registry';

      if (!studentName || !qualification || !certificateId) {
        summary.errors.push({
          row: i + 1,
          certificate_id: certificateId || '(empty)',
          reason: 'Missing required field (student_name, qualification, or certificate_id)'
        });
        continue;
      }

      if (duplicateMode === 'update') {
        const [res] = await connection.query(
          `INSERT INTO legacy_certificates (
            id, certificate_id, student_name, qualification, score, center_name, status, imported_by
          ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
          ON DUPLICATE KEY UPDATE
            student_name = VALUES(student_name),
            qualification = VALUES(qualification),
            score = VALUES(score),
            center_name = VALUES(center_name),
            imported_by = VALUES(imported_by)`,
          [uuidv4(), certificateId.slice(0, 120), studentName.slice(0, 255), qualification.slice(0, 500), score, centerName, importedBy]
        );
        // MySQL affectedRows: 1 = inserted, 2 = updated
        if (res.affectedRows === 1) {
          summary.inserted++;
        } else {
          summary.updated++;
        }
      } else {
        const [res] = await connection.query(
          `INSERT IGNORE INTO legacy_certificates (
            id, certificate_id, student_name, qualification, score, center_name, status, imported_by
          ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
          [uuidv4(), certificateId.slice(0, 120), studentName.slice(0, 255), qualification.slice(0, 500), score, centerName, importedBy]
        );
        if (res.affectedRows === 1) {
          summary.inserted++;
        } else {
          summary.skipped++;
        }
      }
    }

    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }

  return summary;
}

