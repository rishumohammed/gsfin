import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';
import { normalizeHexColor } from './certificate.service.js';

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
      qualification_number VARCHAR(100) NULL,
      cpd_points INT NULL,
      certificate_accent_color VARCHAR(20) NULL,
      imported_by CHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_legacy_cert_status (certificate_id, status),
      INDEX idx_legacy_student_name (student_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const extraCols = [
    'ALTER TABLE legacy_certificates ADD COLUMN qualification_number VARCHAR(100) NULL',
    'ALTER TABLE legacy_certificates ADD COLUMN cpd_points INT NULL',
    'ALTER TABLE legacy_certificates ADD COLUMN certificate_accent_color VARCHAR(20) NULL'
  ];
  for (const ddl of extraCols) {
    try {
      await pool.query(ddl);
    } catch (_) {}
  }

  tableEnsured = true;
}

/**
 * Parse a CSV/API issue date into a MySQL DATE string ('YYYY-MM-DD') or null.
 * Supports YYYY-MM-DD (including ISO timestamps), DD/MM/YYYY, and DD-MM-YYYY.
 */
export function parseLegacyIssueDate(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  const text = String(rawVal).trim();
  if (!text) return null;

  let year;
  let month;
  let day;
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const dmyMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(text);
    if (!dmyMatch) return null;
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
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
      const qualNumRaw = raw.qualification_number ?? raw.qualificationNumber ?? '';
      const qualificationNumber = String(qualNumRaw).trim() ? String(qualNumRaw).trim().slice(0, 100) : null;
      const cpdRaw = raw.cpd_points ?? raw.cpdPoints;
      const cpdPoints = cpdRaw !== undefined && cpdRaw !== null && String(cpdRaw).trim() !== ''
        ? Math.max(0, parseInt(cpdRaw, 10) || 0)
        : null;
      const accentColor = normalizeHexColor(raw.certificate_accent_color ?? raw.accentColor);
      const issuedAtRaw =
        raw.issued_at ??
        raw.issuedAt ??
        raw.certificate_created_date ??
        raw.certificateCreatedDate ??
        raw.issue_date ??
        raw.issueDate ??
        raw.issued_date ??
        raw.issuedDate ??
        raw.created_date ??
        raw.createdDate;
      const issuedAt = parseLegacyIssueDate(issuedAtRaw);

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
            id, certificate_id, student_name, qualification, score, center_name, issued_at, status, qualification_number, cpd_points, certificate_accent_color, imported_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            student_name = VALUES(student_name),
            qualification = VALUES(qualification),
            score = VALUES(score),
            center_name = VALUES(center_name),
            issued_at = COALESCE(VALUES(issued_at), issued_at),
            qualification_number = COALESCE(VALUES(qualification_number), qualification_number),
            cpd_points = COALESCE(VALUES(cpd_points), cpd_points),
            certificate_accent_color = COALESCE(VALUES(certificate_accent_color), certificate_accent_color),
            imported_by = VALUES(imported_by)`,
          [uuidv4(), certificateId.slice(0, 120), studentName.slice(0, 255), qualification.slice(0, 500), score, centerName, issuedAt, qualificationNumber, cpdPoints, accentColor, importedBy]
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
            id, certificate_id, student_name, qualification, score, center_name, issued_at, status, qualification_number, cpd_points, certificate_accent_color, imported_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
          [uuidv4(), certificateId.slice(0, 120), studentName.slice(0, 255), qualification.slice(0, 500), score, centerName, issuedAt, qualificationNumber, cpdPoints, accentColor, importedBy]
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

