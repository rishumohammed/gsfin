import PDFDocument from 'pdfkit';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure certificates output directory exists
const certsDir = path.join(__dirname, '../../uploads/certificates');
if (!fsSync.existsSync(certsDir)) {
  fsSync.mkdirSync(certsDir, { recursive: true });
}

// Brand Visual Design Tokens (GSFIN Official Red & Ink Palette)
const RED = '#E4202A';
const INK = '#1A1A1A';
const MUTE = '#6B6B6B';
const LINE = '#DCDCDC';
const BLACK = '#000000';

export class CertificateService {
  /**
   * Helper to fetch full certificate config from system_config table
   */
  static async getCertificateConfig() {
    const config = {
      logoAbsPath: null,
      sealAbsPath: null,
      sig1ImageAbsPath: null,
      sig1Name: '',
      sig1Title: '',
      sig2ImageAbsPath: null,
      sig2Name: '',
      sig2Title: '',
    };

    try {
      const [rows] = await pool.query(
        "SELECT `key`, `value` FROM system_config WHERE `key` LIKE 'certificate_%'"
      );
      const map = {};
      for (const row of rows) {
        map[row.key] = row.value;
      }

      const resolveAbsPath = (relPath) => {
        if (!relPath) return null;
        const normalized = relPath.startsWith('/') ? relPath : '/' + relPath;
        const abs = path.join(__dirname, '../../', normalized);
        return fsSync.existsSync(abs) ? abs : null;
      };

      if (map.certificate_logo) config.logoAbsPath = resolveAbsPath(map.certificate_logo);
      if (map.certificate_seal) config.sealAbsPath = resolveAbsPath(map.certificate_seal);
      if (map.certificate_sig1_image) config.sig1ImageAbsPath = resolveAbsPath(map.certificate_sig1_image);
      if (map.certificate_sig1_name !== undefined) config.sig1Name = map.certificate_sig1_name;
      if (map.certificate_sig1_title !== undefined) config.sig1Title = map.certificate_sig1_title;
      if (map.certificate_sig2_image) config.sig2ImageAbsPath = resolveAbsPath(map.certificate_sig2_image);
      if (map.certificate_sig2_name !== undefined) config.sig2Name = map.certificate_sig2_name;
      if (map.certificate_sig2_title !== undefined) config.sig2Title = map.certificate_sig2_title;
      if (map.certificate_default_center !== undefined && map.certificate_default_center !== '') config.defaultCenter = map.certificate_default_center;
      if (map.certificate_validity_years !== undefined && map.certificate_validity_years !== '') config.validityYears = map.certificate_validity_years;
      if (map.certificate_verify_base_url !== undefined && map.certificate_verify_base_url !== '') config.verifyBaseUrl = map.certificate_verify_base_url;
    } catch (_) { /* ignore config fetch failure fallback to defaults */ }

    // Fallback logo if not configured
    if (!config.logoAbsPath) {
      const defaultLogoPaths = [
        path.join(__dirname, '../../uploads/branding/logo.png'),
        path.join(__dirname, '../../../frontend/public/assets/images/logo.png'),
        path.join(__dirname, '../../uploads/branding/logo.webp'),
        path.join(__dirname, '../../../frontend/public/logo.webp')
      ];
      for (const p of defaultLogoPaths) {
        if (fsSync.existsSync(p)) {
          config.logoAbsPath = p;
          break;
        }
      }
    }

    return config;
  }

  /**
   * Generates a unique certificate number in GSFIN-YYMM-XXXXX format
   */
  static async generateCertificateNumber() {
    try {
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const yy = String(now.getFullYear()).slice(-2);
      
      const [[res]] = await pool.query('SELECT COUNT(*) as count FROM public_exam_issued_certificates');
      const count = (res && res.count) ? res.count : 0;
      const seq = String(count + 1).padStart(4, '0');
      return `GSFIN-${yy}${mm}-${seq}`;
    } catch (e) {
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const yy = String(now.getFullYear()).slice(-2);
      const rand = String(Math.floor(1000 + Math.random() * 9000));
      return `GSFIN-${yy}${mm}-${rand}`;
    }
  }

  /**
   * Generates a GSFIN-styled verified certificate as a PDF & standalone HTML
   * @param {string} candidateName 
   * @param {string} examName 
   * @param {Date|string} date 
   * @param {Object|string|null} customOptions Or logoAbsPath string for backwards compatibility
   * @param {string|null} certificateNumber Custom certificate number or auto-generated if null
   * @returns {Promise<{ buffer: Buffer, pdfUrl: string, certificateNumber: string }>}
   */
  static async generateParticipationCertificate(candidateName, examName, date, customOptions = null, certificateNumber = null) {
    let opts = {};
    if (typeof customOptions === 'string') {
      opts = { logoAbsPath: customOptions };
    } else if (customOptions && typeof customOptions === 'object') {
      opts = customOptions;
    }

    const sysConfig = await CertificateService.getCertificateConfig();
    const config = { ...sysConfig, ...opts };
    const certNo = certificateNumber || await CertificateService.generateCertificateNumber();

    const cName = candidateName || 'Candidate';
    const eName = examName || 'Codex HACCP';
    const issueDateObj = date ? new Date(date) : new Date();
    const issueDateStr = !isNaN(issueDateObj.getTime())
      ? issueDateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      : '24 October 2026';

    const validityYears = Math.max(1, Number(config.validityYears) || 3);
    const validThroughObj = new Date(issueDateObj);
    validThroughObj.setFullYear(validThroughObj.getFullYear() + validityYears);
    validThroughObj.setDate(validThroughObj.getDate() - 1);
    const validThroughStr = !isNaN(validThroughObj.getTime())
      ? validThroughObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      : '23 October 2029';

    const centerNameStr = opts.centerName || config.defaultCenter || 'London Academy of Food Safety';
    const cleanCertSuffix = certNo.replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '0842';
    const verifyBase = (config.verifyBaseUrl || 'verify.gsfin.org/c/').replace(/^https?:\/\//, '');
    const normalizedVerifyBase = verifyBase.endsWith('/') || verifyBase.endsWith('=') ? verifyBase : `${verifyBase}/`;
    const verifyUrlStr = opts.verifyUrl || `${normalizedVerifyBase}${cleanCertSuffix}`;
    const docRefStr = `GSFIN-CX-${cleanCertSuffix}-A`;
    const secHashStr = 'e4a8…7c19';
    const sigNameStr = config.sig1Name || 'A. Al-Mansoor';
    const sigTitleStr = config.sig1Title || 'Director of Certification';

    return new Promise((resolve, reject) => {
      try {
        // Portrait A4 (210mm x 297mm -> 595.28 pt x 841.89 pt)
        const doc = new PDFDocument({
          layout: 'portrait',
          size: 'A4',
          margin: 0,
        });

        const buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', async () => {
          const pdfData = Buffer.concat(buffers);
          const certUid = uuidv4();
          const filename = `cert_${certUid}.pdf`;
          const filepath = path.join(certsDir, filename);

          try {
            await fs.writeFile(filepath, pdfData);
            const pdfUrl = `/uploads/certificates/${filename}`;

            // Also write HTML version for seamless interactive rendering / web printing
            try {
              const htmlFilename = `cert_${certUid}.html`;
              const htmlFilePath = path.join(certsDir, htmlFilename);
              const htmlContent = CertificateService.buildCertificateHtml({
                candidateName: cName,
                examTitle: eName,
                certificateNumber: certNo,
                issueDate: issueDateStr,
                validThrough: validThroughStr,
                centerName: centerNameStr,
                verifyUrl: verifyUrlStr,
                docRef: docRefStr,
                secHash: secHashStr,
                sigName: sigNameStr,
                sigTitle: sigTitleStr,
                logoAbsPath: config.logoAbsPath
              });
              await fs.writeFile(htmlFilePath, htmlContent, 'utf8');
            } catch (_) { /* ignore html write failure */ }

            resolve({ buffer: pdfData, pdfUrl, certificateNumber: certNo });
          } catch (writeErr) {
            reject(writeErr);
          }
        });

        const W = 595.28;
        const H = 841.89;
        const padX = 44;

        // 1. White Page Background
        doc.rect(0, 0, W, H).fill('#FFFFFF');

        // 2. Top Red & Black Brand Header Band (84 pt tall)
        const bandH = 84;
        const blackW = 128;
        const redW = W - blackW;

        // 2a. Left Red Section with Exam Title
        doc.rect(0, 0, redW, bandH).fill(RED);
        const titleLen = eName.length;
        const bandFontSize = titleLen > 28 ? 19 : (titleLen > 18 ? 22 : 25);
        doc.fontSize(bandFontSize).fillColor('#FFFFFF').font('Times-Bold')
           .text(eName, 28, (bandH - bandFontSize) / 2 - 2, {
             width: redW - 44,
             align: 'left'
           });

        // 2b. Right Black Section with GSFIN
        doc.rect(redW, 0, blackW, bandH).fill(BLACK);
        doc.fontSize(22).fillColor('#FFFFFF').font('Times-Bold')
           .text('GSFIN', redW, (bandH - 22) / 2 - 2, {
             width: blackW,
             align: 'center',
             characterSpacing: 1.5
           });

        // 3. Centered Logo & Certificate No
        let curTopY = bandH + 38;
        if (config.logoAbsPath && fsSync.existsSync(config.logoAbsPath)) {
          try {
            doc.image(config.logoAbsPath, (W - 150) / 2, curTopY, { fit: [150, 46], align: 'center' });
          } catch (_) { /* fallback if logo format error */ }
        }
        curTopY += 58;

        doc.fontSize(8.5).fillColor(MUTE).font('Helvetica')
           .text('CERTIFICATE NO.', 0, curTopY, { width: W, align: 'center', characterSpacing: 0.8 });
        doc.fontSize(11).fillColor(INK).font('Helvetica-Bold')
           .text(certNo, 0, curTopY + 12, { width: W, align: 'center', characterSpacing: 0.5 });

        // 4. Centered Body Content
        doc.fontSize(18).fillColor(RED).font('Times-Italic')
           .text('Certificate of Completion', 0, curTopY + 58, { width: W, align: 'center' });

        doc.fontSize(9.5).fillColor(MUTE).font('Helvetica')
           .text('THIS IS PROUDLY PRESENTED TO', 0, curTopY + 94, { width: W, align: 'center', characterSpacing: 1 });

        const nameLen = cName.length;
        const nameFontSize = nameLen > 24 ? 34 : (nameLen > 18 ? 40 : 44);
        doc.fontSize(nameFontSize).fillColor(INK).font('Times-Roman')
           .text(cName, padX, curTopY + 114, { width: W - padX * 2, align: 'center' });

        const lineY = curTopY + 114 + nameFontSize + 20;
        doc.rect((W - 72) / 2, lineY, 72, 2.5).fill(RED);

        const descY = lineY + 20;
        doc.fontSize(11).fillColor(MUTE).font('Helvetica')
           .text(
             'for successfully completing the prescribed examination and demonstrating professional competence in accordance with the Global Standards for Food Industries.',
             (W - 390) / 2, descY, { width: 390, align: 'center', lineGap: 3.5 }
           );

        const stdY = descY + 62;
        doc.fontSize(26).fillColor(INK).font('Times-Bold')
           .text(eName, padX, stdY, { width: W - padX * 2, align: 'center' });

        // 5. Footer Row (Signatory Left, Seal Center, Registry Right)
        const footTopY = H - 158;

        // Signatory (Left)
        if (config.sig1ImageAbsPath && fsSync.existsSync(config.sig1ImageAbsPath)) {
          try {
            doc.image(config.sig1ImageAbsPath, padX, footTopY, { height: 30, fit: [135, 30] });
          } catch (_) {}
        } else {
          doc.fontSize(16).fillColor(INK).font('Times-Italic')
             .text(sigNameStr, padX, footTopY + 6, { width: 150 });
        }
        doc.moveTo(padX, footTopY + 32).lineTo(padX + 145, footTopY + 32).lineWidth(0.8).stroke(INK);
        doc.fontSize(8).fillColor(MUTE).font('Helvetica')
           .text(`${sigTitleStr}\nGSFIN Examination Board`, padX, footTopY + 38, { width: 155, lineGap: 2 });

        // Official Security Seal (Center)
        const cx = W / 2 - 20;
        const cy = footTopY + 34;
        if (config.sealAbsPath && fsSync.existsSync(config.sealAbsPath)) {
          try {
            doc.image(config.sealAbsPath, cx - 36, cy - 36, { width: 72, height: 72, fit: [72, 72] });
          } catch (_) {}
        } else {
          doc.circle(cx, cy, 36).lineWidth(1).dash(2, { space: 2 }).stroke(RED);
          doc.undash();
          doc.circle(cx, cy, 33).lineWidth(0.8).stroke(INK);
          doc.circle(cx, cy, 31).lineWidth(0.5).stroke(RED);
          doc.circle(cx, cy, 22).fillAndStroke('#FFFFFF', RED);
          doc.fontSize(8).fillColor(RED).font('Times-Bold')
             .text('GSFIN', cx - 22, cy - 7, { width: 44, align: 'center' });
          doc.fontSize(4.2).fillColor(MUTE).font('Helvetica-Bold')
             .text('VERIFIED', cx - 22, cy + 2, { width: 44, align: 'center', characterSpacing: 1 });

          const drawStar = (sx, sy, rOuter = 2.2, rInner = 0.9) => {
            doc.save();
            for (let p = 0; p < 10; p++) {
              const r = p % 2 === 0 ? rOuter : rInner;
              const angle = (Math.PI / 5) * p - Math.PI / 2;
              const px = sx + r * Math.cos(angle);
              const py = sy + r * Math.sin(angle);
              if (p === 0) doc.moveTo(px, py);
              else doc.lineTo(px, py);
            }
            doc.closePath().fill(RED);
            doc.restore();
          };
          drawStar(cx - 8, cy + 11);
          drawStar(cx, cy + 11);
          drawStar(cx + 8, cy + 11);
        }

        // Registry Data (Right)
        const rightEdge = W - padX;
        let curY = footTopY + 4;
        const regEntries = [
          ['DATE OF ISSUANCE', issueDateStr],
          ['VALID THROUGH', validThroughStr],
          ['ACCREDITED CENTER', centerNameStr],
          ['VERIFICATION', verifyUrlStr]
        ];
        for (const [k, v] of regEntries) {
          const keyText = `${k}  `;
          doc.fontSize(7.5).font('Helvetica-Bold');
          const valW = doc.widthOfString(v);
          doc.fontSize(7.5).font('Helvetica');
          const keyW = doc.widthOfString(keyText);
          doc.fillColor(MUTE).font('Helvetica').text(keyText, rightEdge - valW - keyW, curY, { lineBreak: false });
          doc.fillColor(INK).font('Helvetica-Bold').text(v, rightEdge - valW, curY, { lineBreak: false });
          curY += 14;
        }

        // 6. Bottom Security Tag Bar
        const barY = H - 64;
        doc.moveTo(padX, barY).lineTo(W - padX, barY).lineWidth(0.8).stroke(LINE);
        doc.fontSize(7.2).fillColor(MUTE).font('Helvetica')
           .text('GSFIN / GLOBAL STANDARDS FOR FOOD INDUSTRIES • CODEX ALIMENTARIUS COMPLIANT', padX, barY + 10, { width: 310 });
        doc.fontSize(7.5).fillColor(INK).font('Times-Italic')
           .text(`Doc. Ref. ${docRefStr} • Security Hash: ${secHashStr}`, W - padX - 200, barY + 10, { width: 200, align: 'right' });

        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Builds pixel-perfect HTML certificate matching the user's template
   */
  static buildCertificateHtml({
    candidateName,
    examTitle,
    certificateNumber,
    issueDate,
    validThrough,
    centerName,
    verifyUrl,
    docRef,
    secHash,
    sigName,
    sigTitle,
    logoAbsPath
  }) {
    let logoDataUrl = '';
    if (logoAbsPath && fsSync.existsSync(logoAbsPath)) {
      try {
        const ext = path.extname(logoAbsPath).replace('.', '') || 'png';
        const fileBuf = fsSync.readFileSync(logoAbsPath);
        logoDataUrl = `data:image/${ext};base64,${fileBuf.toString('base64')}`;
      } catch (_) {}
    }
    if (!logoDataUrl) {
      logoDataUrl = '/assets/images/logo.png';
    }

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>GSFIN Certificate – ${examTitle}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,500;0,700;1,500&family=Hanken+Grotesk:wght@400;500;600&display=swap">
<style>
:root{--red:#E4202A;--ink:#1a1a1a;--mute:#6b6b6b;--line:#dcdcdc;--paper:#fff;--stage:#ececec;--serif:"Playfair Display",Georgia,serif;--sans:"Hanken Grotesk",system-ui,sans-serif}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--stage:#1c1c1c}}
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{background:var(--stage);font-family:var(--sans);color:var(--ink);display:flex;align-items:center;justify-content:center;overflow:hidden;padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0)}
#fit{width:794px;height:1123px;transform-origin:center}
.page{position:relative;width:794px;height:1123px;background:var(--paper);display:grid;grid-template-rows:110px 1fr;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.top-band{display:grid;grid-template-columns:1fr 170px;width:100%;height:110px}
.top-band .r{background:var(--red);display:flex;align-items:center;padding:0 36px;overflow:hidden}
.top-band .r span{font:700 32px/1.1 var(--serif);color:#fff;letter-spacing:.01em}
.top-band .b{background:#000;display:grid;place-items:center;color:#fff;font:700 28px var(--serif);letter-spacing:.06em}
.main{padding:44px 52px 34px;display:flex;flex-direction:column;justify-content:space-between;text-align:center}
.top{display:flex;flex-direction:column;align-items:center;gap:14px}
.top img{height:58px;display:block;object-fit:contain}
.no{text-align:center;font-size:11px;color:var(--mute);line-height:1.45;letter-spacing:.08em}
.no b{display:block;font:600 14px var(--sans);color:var(--ink);letter-spacing:.05em;margin-top:2px}
.body{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px 0}
.kind{font:500 italic 24px var(--serif);color:var(--red);margin-bottom:26px}
.lead{font-size:13px;color:var(--mute);margin-bottom:10px;letter-spacing:.1em}
.name{font:500 58px/1.08 var(--serif);letter-spacing:-.01em;max-width:660px}
.rule{width:96px;height:3px;background:var(--red);margin:26px auto 24px}
.txt{font-size:14.5px;line-height:1.65;color:var(--mute);max-width:520px;margin:0 auto}
.std{font:700 34px/1.15 var(--serif);margin:18px 0 6px}
.foot{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;text-align:left}
.sig{width:200px;font-size:11.5px;color:var(--mute)}
.sig i{display:block;font:italic 500 24px var(--serif);color:var(--ink);padding-bottom:4px;border-bottom:1px solid var(--ink);margin-bottom:6px}
.seal{width:110px;height:110px}
.reg{text-align:right;font-size:11.5px;color:var(--mute);line-height:1.6}
.reg b{color:var(--ink);font-weight:600}
.tag{margin-top:22px;padding-top:14px;border-top:1px solid var(--line);display:flex;justify-content:space-between;font-size:11px;color:var(--mute);text-align:left}
.tag em{font:italic 500 12.5px var(--serif);color:var(--ink)}
@media print{@page{size:210mm 297mm;margin:0}html,body{height:auto;background:#fff;overflow:visible;display:block;padding:0}#fit{transform:none!important;width:210mm;height:297mm}.page{width:210mm;height:297mm;box-shadow:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div id="fit"><div class="page">
 <header class="top-band"><div class="r"><span>${examTitle}</span></div><div class="b">GSFIN</div></header>
 <main class="main">
  <div class="top"><img alt="GSFIN – Global Standards for Food Industries" src="${logoDataUrl}">
  <div class="no">CERTIFICATE NO.<b>${certificateNumber}</b></div></div>
  <div class="body">
   <div class="kind">Certificate of Completion</div>
   <div class="lead">THIS IS PROUDLY PRESENTED TO</div>
   <h1 class="name">${candidateName}</h1>
   <div class="rule"></div>
   <p class="txt">for successfully completing the prescribed examination and demonstrating professional competence in accordance with the Global Standards for Food Industries.</p>
   <div class="std">${examTitle}</div>
  </div>
  <div class="foot">
   <div class="sig"><i>${sigName}</i>${sigTitle}<br>GSFIN Examination Board</div>
   <svg class="seal" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
     <defs>
       <path id="seal-text-path" d="M 60,60 m -44,0 a 44,44 0 1,1 88,0 a 44,44 0 1,1 -88,0" />
     </defs>
     <circle cx="60" cy="60" r="56" fill="none" stroke="#E4202A" stroke-width="1.5" stroke-dasharray="3 2" />
     <circle cx="60" cy="60" r="52" fill="none" stroke="#1A1A1A" stroke-width="1.2" />
     <circle cx="60" cy="60" r="49" fill="none" stroke="#E4202A" stroke-width="0.8" />
     <text font-family="'Hanken Grotesk', sans-serif" font-size="7.2" font-weight="700" fill="#1A1A1A" letter-spacing="0.12em">
       <textPath href="#seal-text-path" startOffset="50%" text-anchor="middle">
         GLOBAL STANDARDS FOR FOOD INDUSTRIES • OFFICIAL SEAL •
       </textPath>
     </text>
     <circle cx="60" cy="60" r="33" fill="#FFFFFF" stroke="#E4202A" stroke-width="1.2" />
     <circle cx="60" cy="60" r="30" fill="none" stroke="#DCDCDC" stroke-width="0.8" />
     <g transform="translate(60, 48)">
       <path d="M-8,-2 L0,-9 L8,-2 L5,8 L-5,8 Z" fill="#E4202A" opacity="0.12" />
       <path d="M-6,0 L0,-6 L6,0 L4,6 L-4,6 Z" fill="none" stroke="#E4202A" stroke-width="1.2" />
     </g>
     <text x="60" y="65" text-anchor="middle" font-family="'Playfair Display', Georgia, serif" font-size="13" font-weight="700" fill="#E4202A" letter-spacing="0.08em">GSFIN</text>
     <text x="60" y="73" text-anchor="middle" font-family="'Hanken Grotesk', sans-serif" font-size="5.2" font-weight="600" fill="#6B6B6B" letter-spacing="0.15em">VERIFIED</text>
     <text x="60" y="80" text-anchor="middle" font-size="6" fill="#E4202A">★ ★ ★</text>
   </svg>
   <div class="reg">
    <div>DATE OF ISSUANCE &nbsp;<b>${issueDate}</b></div>
    <div>VALID THROUGH &nbsp;<b>${validThrough}</b></div>
    <div>ACCREDITED CENTER &nbsp;<b>${centerName}</b></div>
    <div>VERIFICATION &nbsp;<b>${verifyUrl}</b></div>
   </div>
  </div>
  <div class="tag">
   <span>GSFIN / GLOBAL STANDARDS FOR FOOD INDUSTRIES &bull; CODEX ALIMENTARIUS COMPLIANT</span>
   <em>Doc. Ref. ${docRef} &bull; Security Hash: ${secHash}</em>
  </div>
 </main>
</div></div>
</body></html>`;
  }
}
