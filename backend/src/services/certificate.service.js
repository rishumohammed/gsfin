import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { PNG } from 'pngjs';
import { pool } from '../db/connection.js';
import { CERTIFICATE_LAYOUT } from '../config/certificate-layout.js';
import { QrService } from './qr.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const certsDir = path.join(__dirname, '../../uploads/certificates');
if (!fsSync.existsSync(certsDir)) {
  fsSync.mkdirSync(certsDir, { recursive: true });
}

const MASTER_TEMPLATE_PATH = path.join(__dirname, '../../', CERTIFICATE_LAYOUT.masterTemplateRelativePath);
const RIBBON_MASK_PATH = path.join(__dirname, '../../', CERTIFICATE_LAYOUT.ribbonMaskRelativePath);

let cachedMaskPng = null;
const tintedRibbonCache = new Map();

export function normalizeHexColor(hex) {
  if (!hex || typeof hex !== 'string') return null;
  let clean = hex.trim();
  if (!clean) return null;
  if (!clean.startsWith('#')) clean = `#${clean}`;
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    clean = `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) return null;
  return clean.toUpperCase();
}

function getTintedRibbonPngBuffer(hexColor) {
  const normalized = normalizeHexColor(hexColor);
  const defaultHex = normalizeHexColor(CERTIFICATE_LAYOUT.defaultAccentColor) || '#8DC63F';
  if (!normalized || normalized === defaultHex) return null;

  if (tintedRibbonCache.has(normalized)) {
    return tintedRibbonCache.get(normalized);
  }

  if (!fsSync.existsSync(RIBBON_MASK_PATH)) {
    return null;
  }

  if (!cachedMaskPng) {
    cachedMaskPng = PNG.sync.read(fsSync.readFileSync(RIBBON_MASK_PATH));
  }

  const targetR = parseInt(normalized.slice(1, 3), 16);
  const targetG = parseInt(normalized.slice(3, 5), 16);
  const targetB = parseInt(normalized.slice(5, 7), 16);

  const out = new PNG({ width: cachedMaskPng.width, height: cachedMaskPng.height });
  const srcData = cachedMaskPng.data;
  const dstData = out.data;

  for (let i = 0; i < srcData.length; i += 4) {
    const alpha = srcData[i + 3];
    if (alpha === 0) continue;
    const shade = srcData[i] / 255;
    dstData[i] = Math.round(targetR * shade);
    dstData[i + 1] = Math.round(targetG * shade);
    dstData[i + 2] = Math.round(targetB * shade);
    dstData[i + 3] = alpha;
  }

  const buf = PNG.sync.write(out);
  if (tintedRibbonCache.size >= 32) {
    const firstKey = tintedRibbonCache.keys().next().value;
    tintedRibbonCache.delete(firstKey);
  }
  tintedRibbonCache.set(normalized, buf);
  return buf;
}

function formatAwardDate(input) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnly) {
      const mIdx = Number(dateOnly[2]) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        return `${dateOnly[3]}/${months[mIdx]}/${dateOnly[1]}`;
      }
    }
  }
  const d = input ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) return String(input || '');
  const day = String(d.getDate()).padStart(2, '0');
  return `${day}/${months[d.getMonth()]}/${d.getFullYear()}`;
}

function toSpacedUpper(text) {
  return String(text || '')
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .map((word) => word.split('').join(' '))
    .join('   ');
}

function fitFontSize(font, text, maxWidth, startSize, minSize) {
  let size = startSize;
  while (size > minSize && font.widthOfTextAtSize(text, size) > maxWidth) {
    size -= 0.5;
  }
  return Math.max(size, minSize);
}

function wrapLines(font, text, fontSize, maxWidth, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    // Append any remaining words onto last line if we broke early
    const consumedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const rest = words.slice(consumedWords).join(' ');
    lines.push(rest || current);
  }
  return lines.length ? lines : [String(text || '')];
}

function splitQualificationTitle(rawTitle, explicitPrefix, explicitSubtitle) {
  const titleStr = String(rawTitle || 'GSFIN Certification').trim();
  let prefix = explicitPrefix || '';
  let mainTitle = titleStr;
  let subtitle = explicitSubtitle || '';

  // Extract trailing "(...)" if subtitle wasn't explicitly passed
  if (!subtitle) {
    const parenMatch = mainTitle.match(/^(.*?)\s*(\([^)]+\))\s*$/);
    if (parenMatch) {
      mainTitle = parenMatch[1].trim();
      subtitle = parenMatch[2].trim();
    }
  } else if (!subtitle.startsWith('(')) {
    subtitle = `(${subtitle})`;
  }

  // Extract leading "GSFIN International Award in ..." if prefix wasn't explicitly passed
  if (!prefix) {
    const prefixMatch = mainTitle.match(/^(GSFIN\s+(?:International\s+)?(?:Award|Certificate|Diploma)\s+in)\s+(.+)$/i);
    if (prefixMatch) {
      prefix = prefixMatch[1].trim();
      mainTitle = prefixMatch[2].trim();
    } else {
      prefix = 'GSFIN International Award in';
    }
  }

  return { prefix, mainTitle, subtitle };
}

export class CertificateService {
  /**
   * Fetch certificate configuration from system_config table.
   */
  static async getCertificateConfig() {
    const config = {
      logoAbsPath: null,
      sealAbsPath: null,
      sig1ImageAbsPath: null,
      sig1Name: '',
      sig1Title: '',
      defaultCenter: 'GSFIN',
      validityYears: 3,
      verifyBaseUrl: CERTIFICATE_LAYOUT.verifyBaseUrl,
      defaultAccentColor: CERTIFICATE_LAYOUT.defaultAccentColor,
    };

    try {
      const [rows] = await pool.query(
        "SELECT `key`, `value` FROM system_config WHERE `key` IN ('certificate_logo', 'certificate_seal', 'certificate_sig1_image', 'certificate_sig1_name', 'certificate_sig1_title', 'certificate_default_center', 'certificate_validity_years', 'certificate_verify_base_url', 'certificate_default_accent_color')"
      );
      for (const row of rows) {
        if (!row.value) continue;
        if (row.key === 'certificate_logo') {
          const abs = path.join(process.cwd(), row.value.startsWith('/') ? row.value.slice(1) : row.value);
          if (fsSync.existsSync(abs)) config.logoAbsPath = abs;
        } else if (row.key === 'certificate_seal') {
          const abs = path.join(process.cwd(), row.value.startsWith('/') ? row.value.slice(1) : row.value);
          if (fsSync.existsSync(abs)) config.sealAbsPath = abs;
        } else if (row.key === 'certificate_sig1_image') {
          const abs = path.join(process.cwd(), row.value.startsWith('/') ? row.value.slice(1) : row.value);
          if (fsSync.existsSync(abs)) config.sig1ImageAbsPath = abs;
        } else if (row.key === 'certificate_sig1_name') config.sig1Name = row.value;
        else if (row.key === 'certificate_sig1_title') config.sig1Title = row.value;
        else if (row.key === 'certificate_default_center') config.defaultCenter = row.value;
        else if (row.key === 'certificate_validity_years') config.validityYears = parseInt(row.value, 10) || 3;
        else if (row.key === 'certificate_verify_base_url') config.verifyBaseUrl = row.value;
        else if (row.key === 'certificate_default_accent_color') {
          config.defaultAccentColor = normalizeHexColor(row.value) || CERTIFICATE_LAYOUT.defaultAccentColor;
        }
      }
    } catch (_) {
      // Fallback to defaults
    }
    return config;
  }

  /**
   * Generate an A4 Portrait GSFIN certificate PDF by stamping dynamic fields and QR code
   * onto the clean master PDF template using pdf-lib.
   * Used for BOTH browser preview and PDF download to guarantee 100% visual consistency.
   */
  static async generateDynamicCertificatePdf({
    studentName,
    qualificationPrefix = '',
    qualificationTitle,
    qualificationSubtitle = '',
    qualificationNumber = '',
    awardDate = new Date(),
    certificateNumber,
    achievement = 'DISTINCTION',
    cpdPoints = 18,
    accentColor = null,
    saveToDisk = false,
  }) {
    if (!fsSync.existsSync(MASTER_TEMPLATE_PATH)) {
      throw new Error(`Certificate master template not found at ${MASTER_TEMPLATE_PATH}`);
    }

    const masterBytes = await fs.readFile(MASTER_TEMPLATE_PATH);
    const pdfDoc = await PDFDocument.load(masterBytes);
    const page = pdfDoc.getPages()[0];

    // Recolor the right-edge curved ribbon if a non-default accent color is configured
    let effectiveAccent = normalizeHexColor(accentColor);
    if (!effectiveAccent) {
      const cfg = await CertificateService.getCertificateConfig();
      effectiveAccent = normalizeHexColor(cfg.defaultAccentColor) || CERTIFICATE_LAYOUT.defaultAccentColor;
    }
    const tintedPngBuffer = getTintedRibbonPngBuffer(effectiveAccent);
    if (tintedPngBuffer) {
      const tintedImage = await pdfDoc.embedPng(tintedPngBuffer);
      const { width, height } = page.getSize();
      page.drawImage(tintedImage, { x: 0, y: 0, width, height });
    }

    const fonts = {
      serifBold: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
      sansBold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
      sansRegular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    };

    const F = CERTIFICATE_LAYOUT.fields;
    const certNo = String(certificateNumber || `GFQ${Math.floor(1000000 + Math.random() * 9000000)}`);

    // 1. Student Name (spaced uppercase, auto-scaled; falls back to compact uppercase if very long)
    const rawName = String(studentName || 'Candidate').trim();
    const spacedName = toSpacedUpper(rawName);
    const nameCfg = F.studentName;
    const nameFont = fonts[nameCfg.font];
    let nameText = spacedName;
    let nameSize = fitFontSize(nameFont, nameText, nameCfg.maxWidth, nameCfg.fontSize, nameCfg.minFontSize);
    if (nameFont.widthOfTextAtSize(nameText, nameSize) > nameCfg.maxWidth) {
      nameText = rawName.toUpperCase();
      nameSize = fitFontSize(nameFont, nameText, nameCfg.maxWidth, nameCfg.fontSize, nameCfg.minFontSize);
    }
    page.drawText(nameText, {
      x: nameCfg.x,
      y: nameCfg.y,
      size: nameSize,
      font: nameFont,
      color: rgb(...nameCfg.color),
    });

    // 2. Qualification Prefix, Red Main Title, and Subtitle
    const { prefix, mainTitle, subtitle } = splitQualificationTitle(
      qualificationTitle,
      qualificationPrefix,
      qualificationSubtitle
    );

    const pCfg = F.qualificationPrefix;
    const pFont = fonts[pCfg.font];
    const pSize = fitFontSize(pFont, prefix, pCfg.maxWidth, pCfg.fontSize, pCfg.minFontSize);
    page.drawText(prefix, {
      x: pCfg.x,
      y: pCfg.y,
      size: pSize,
      font: pFont,
      color: rgb(...pCfg.color),
    });

    const tCfg = F.qualificationTitle;
    const tFont = fonts[tCfg.font];
    let tSize = fitFontSize(tFont, mainTitle, tCfg.maxWidth, tCfg.fontSize, tCfg.minFontSize);
    let titleLines = [mainTitle];
    let extraTitleOffset = 0;
    if (tFont.widthOfTextAtSize(mainTitle, tSize) > tCfg.maxWidth) {
      tSize = Math.max(tCfg.minFontSize, 15.5);
      titleLines = wrapLines(tFont, mainTitle, tSize, tCfg.maxWidth, 2);
      extraTitleOffset = (titleLines.length - 1) * (tSize + 4);
    }
    titleLines.forEach((line, idx) => {
      page.drawText(line, {
        x: tCfg.x,
        y: tCfg.y - idx * (tSize + 4),
        size: tSize,
        font: tFont,
        color: rgb(...tCfg.color),
      });
    });

    if (subtitle) {
      const sCfg = F.qualificationSubtitle;
      const sFont = fonts[sCfg.font];
      const sSize = fitFontSize(sFont, subtitle, sCfg.maxWidth, sCfg.fontSize, sCfg.minFontSize);
      page.drawText(subtitle, {
        x: sCfg.x,
        y: sCfg.y - extraTitleOffset,
        size: sSize,
        font: sFont,
        color: rgb(...sCfg.color),
      });
    }

    // 3. Metadata Values (: Qualification number, : Date of award, : Certificate number)
    const metaRows = [
      { cfg: F.qualificationNumberValue, text: `:  ${qualificationNumber || 'GBIA7301/3'}` },
      { cfg: F.awardDateValue, text: `:  ${formatAwardDate(awardDate)}` },
      { cfg: F.certificateNumberValue, text: `:  ${certNo}` },
    ];
    for (const row of metaRows) {
      const mFont = fonts[row.cfg.font];
      const mSize = fitFontSize(mFont, row.text, row.cfg.maxWidth, row.cfg.fontSize, row.cfg.minFontSize);
      page.drawText(row.text, {
        x: row.cfg.x,
        y: row.cfg.y,
        size: mSize,
        font: mFont,
        color: rgb(...row.cfg.color),
      });
    }

    // 4. Achievement / Distinction
    if (achievement) {
      const aCfg = F.achievement;
      const aFont = fonts[aCfg.font];
      const aText = String(achievement).trim().toUpperCase();
      const aSize = fitFontSize(aFont, aText, aCfg.maxWidth, aCfg.fontSize, aCfg.minFontSize);
      page.drawText(aText, {
        x: aCfg.x,
        y: aCfg.y,
        size: aSize,
        font: aFont,
        color: rgb(...aCfg.color),
      });
    }

    // 5. CPD Points inside the bottom-right medal (centered)
    const cpdVal = String(cpdPoints ?? 18);
    const cCfg = F.cpdPoints;
    const cFont = fonts[cCfg.font];
    const cSize = fitFontSize(cFont, cpdVal, cCfg.maxWidth, cCfg.fontSize, cCfg.minFontSize);
    const cWidth = cFont.widthOfTextAtSize(cpdVal, cSize);
    page.drawText(cpdVal, {
      x: cCfg.centerX - cWidth / 2,
      y: cCfg.y,
      size: cSize,
      font: cFont,
      color: rgb(...cCfg.color),
    });

    // 6. Dynamic QR Code
    const verifyUrl = QrService.getVerificationUrl(certNo);
    const qrPngBuffer = await QrService.generateQrPngBuffer(verifyUrl);
    const qrImage = await pdfDoc.embedPng(qrPngBuffer);
    const qrCfg = CERTIFICATE_LAYOUT.qrCode;
    page.drawImage(qrImage, {
      x: qrCfg.x,
      y: qrCfg.y,
      width: qrCfg.width,
      height: qrCfg.height,
    });

    const pdfBytes = await pdfDoc.save();
    const buffer = Buffer.from(pdfBytes);

    let pdfUrl = null;
    if (saveToDisk) {
      const filename = `cert_${uuidv4()}.pdf`;
      const filepath = path.join(certsDir, filename);
      await fs.writeFile(filepath, buffer);
      pdfUrl = `/uploads/certificates/${filename}`;
    }

    return { buffer, pdfUrl, certificateNumber: certNo, verifyUrl };
  }

  /**
   * Backward-compatible wrapper used by existing public-exam & admin certificate issuance routes.
   */
  static async generateParticipationCertificate(
    candidateName,
    examName,
    issuedDate = new Date(),
    _logoAbsPath = null,
    existingCertNumber = null,
    extra = {}
  ) {
    const certificateNumber =
      existingCertNumber || `GFQ${Math.floor(1000000 + Math.random() * 9000000)}`;

    return CertificateService.generateDynamicCertificatePdf({
      studentName: candidateName,
      qualificationPrefix: extra.qualificationPrefix || '',
      qualificationTitle: examName,
      qualificationSubtitle: extra.qualificationSubtitle || '',
      qualificationNumber: extra.qualificationNumber || '',
      awardDate: issuedDate,
      certificateNumber,
      achievement: extra.achievement || 'PASS',
      cpdPoints: extra.cpdPoints ?? 18,
      accentColor: extra.accentColor || null,
      saveToDisk: true,
    });
  }
}
