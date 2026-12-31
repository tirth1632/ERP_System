import crypto from "crypto";
import { amountInIndianWords, roundTwo } from "@/modules/hrm/payroll/calculations";

export interface PayslipPdfInput {
  company: {
    companyName: string;
    tagline?: string | null;
    address: string;
    gstin?: string | null;
    pan?: string | null;
    pfEstCode?: string | null;
    esiCode?: string | null;
  };
  periodLabel: string; // e.g. "December 2026"
  runLabel: string;
  paymentDate?: string | null;
  paymentRef?: string | null;
  employee: {
    empCode: string;
    fullName: string;
    designation: string;
    departmentName: string;
    joiningDate: string;
    panNumber?: string | null;
    uanNumber?: string | null;
    esicNumber?: string | null;
    bankName?: string | null;
    bankAccountMasked?: string | null;
    bankIfsc?: string | null;
  };
  attendance: {
    workingDays: number;
    presentDays: number;
    paidLeaveDays: number;
    lopDays: number;
    overtimeHours: number;
  };
  earnings: Array<{ label: string; amount: number }>;
  deductions: Array<{ label: string; amount: number }>;
  employerContributions: Array<{ label: string; amount: number }>;
  grossEarnings: number;
  totalDeductions: number;
  netPay: number;
  ytd: {
    grossEarnings: number;
    totalDeductions: number;
    pfEmployee: number;
    tds: number;
    netPay: number;
  };
  loanRemainingBalance: number;
  password?: string | null;
}

// ==========================================
// 1. PURE PDF 1.4 STANDARD RC4-128 ENCRYPTION (PDF §7.6.3)
// ==========================================

const PDF_PADDING = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPdfPassword(pw: string): Buffer {
  const bytes = Buffer.from(pw.slice(0, 32), "latin1");
  if (bytes.length >= 32) return bytes.subarray(0, 32);
  return Buffer.concat([bytes, PDF_PADDING.subarray(0, 32 - bytes.length)]);
}

function md5(buf: Buffer): Buffer {
  return crypto.createHash("md5").update(buf).digest();
}

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

function computeOwnerKey(ownerPw: string, userPw: string): Buffer {
  let hash = md5(padPdfPassword(ownerPw || userPw));
  for (let i = 0; i < 50; i++) hash = md5(hash);
  let current = padPdfPassword(userPw);
  for (let i = 0; i < 20; i++) {
    const iterKey = Buffer.alloc(16);
    for (let k = 0; k < 16; k++) iterKey[k] = hash[k] ^ i;
    current = rc4(iterKey, current);
  }
  return current;
}

function computeEncryptionKey(
  userPw: string,
  ownerKey: Buffer,
  permissions: number,
  fileId: Buffer
): Buffer {
  const permBuf = Buffer.alloc(4);
  permBuf.writeInt32LE(permissions, 0);
  let hash = md5(Buffer.concat([padPdfPassword(userPw), ownerKey, permBuf, fileId]));
  for (let i = 0; i < 50; i++) {
    hash = md5(hash.subarray(0, 16));
  }
  return hash.subarray(0, 16);
}

function computeUserKey(encKey: Buffer, fileId: Buffer): Buffer {
  let current = md5(Buffer.concat([PDF_PADDING, fileId]));
  for (let i = 0; i < 20; i++) {
    const iterKey = Buffer.alloc(16);
    for (let k = 0; k < 16; k++) iterKey[k] = encKey[k] ^ i;
    current = rc4(iterKey, current);
  }
  return Buffer.concat([current, Buffer.alloc(16, 0)]);
}

function objectKey(encKey: Buffer, objNum: number, genNum = 0): Buffer {
  const suffix = Buffer.alloc(5);
  suffix[0] = objNum & 0xff;
  suffix[1] = (objNum >> 8) & 0xff;
  suffix[2] = (objNum >> 16) & 0xff;
  suffix[3] = genNum & 0xff;
  suffix[4] = (genNum >> 8) & 0xff;
  return md5(Buffer.concat([encKey, suffix])).subarray(0, 16);
}

// ==========================================
// 2. BRANDED PAYSLIP PDF BUILDER
// ==========================================

function escPdfText(txt: string): string {
  return txt
    .replace(/₹/g, "Rs.")
    .replace(/[•–—]/g, "-")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function fmtCurrency(n: number): string {
  const fixed = roundTwo(n).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `Rs. ${fixed}`;
}

export function buildBrandedPayslipPdf(input: PayslipPdfInput): Buffer {
  const cmds: string[] = [];

  const text = (x: number, y: number, str: string, size = 9, bold = false, rgb = "0.06 0.09 0.16") => {
    cmds.push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(
        1
      )} Tm (${escPdfText(str)}) Tj ET`
    );
  };
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb?: string,
    strokeRgb?: string
  ) => {
    cmds.push("q");
    if (fillRgb) cmds.push(`${fillRgb} rg`);
    if (strokeRgb) cmds.push(`${strokeRgb} RG 0.6 w`);
    cmds.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re`);
    if (fillRgb && strokeRgb) cmds.push("B");
    else if (fillRgb) cmds.push("f");
    else cmds.push("S");
    cmds.push("Q");
  };
  const line = (x1: number, y1: number, x2: number, y2: number, strokeRgb = "0.82 0.85 0.90") => {
    cmds.push(`q ${strokeRgb} RG 0.6 w ${x1} ${y1} m ${x2} ${y2} l S Q`);
  };

  // A4 width = 595, height = 842
  // Branded Top Banner + Vector Joyous Industries Logo Mark
  rect(30, 742, 535, 72, "0.97 0.98 1.00", "0.82 0.87 0.94");
  rect(30, 811, 535, 3, "0.85 0.46 0.02"); // Amber brand top accent bar
  // Geometric "JI" emblem
  rect(44, 757, 42, 42, "0.06 0.14 0.32");
  rect(48, 761, 34, 34, "0.85 0.46 0.02");
  text(55, 773, input.company.companyName.trim().split(/\s+/).map(word=>word[0]).join("").slice(0,2).toUpperCase(), 16, true, "1 1 1");

  text(98, 792, input.company.companyName.toUpperCase(), 14, true, "0.06 0.14 0.32");
  if (input.company.tagline) {
    text(98, 779, input.company.tagline, 8, false, "0.35 0.40 0.48");
  }
  text(98, 767, input.company.address, 7.5, false, "0.35 0.40 0.48");
  text(
    98,
    756,
    `GSTIN: ${input.company.gstin || "-"} | PAN: ${input.company.pan || "-"} | PF Est: ${
      input.company.pfEstCode || "-"
    }`,
    7.5,
    false,
    "0.35 0.40 0.48"
  );

  // Right-aligned Payslip Month pill
  rect(430, 760, 122, 38, "0.06 0.14 0.32");
  text(442, 783, "PAYSLIP", 10, true, "0.99 0.75 0.25");
  text(442, 769, input.periodLabel, 9, true, "1 1 1");

  // Employee Profile Box
  rect(30, 646, 535, 86, undefined, "0.82 0.85 0.90");
  line(30, 712, 565, 712);
  rect(30, 712, 535, 20, "0.94 0.96 0.98");
  text(40, 719, `EMPLOYEE & STATUTORY DETAILS (${input.runLabel})`, 8.5, true, "0.15 0.20 0.30");

  const empLeft: Array<[string, string]> = [
    ["Employee Name", input.employee.fullName],
    ["Employee Code", input.employee.empCode],
    ["Designation", input.employee.designation],
    ["Department", input.employee.departmentName],
    ["Date of Joining", input.employee.joiningDate],
  ];
  const empRight: Array<[string, string]> = [
    ["Bank Account", `${input.employee.bankName || "-"} (${input.employee.bankAccountMasked || "Missing"})`],
    ["IFSC Code", input.employee.bankIfsc || "-"],
    ["PAN / UAN", `${input.employee.panNumber || "-"} / ${input.employee.uanNumber || "-"}`],
    ["ESIC Number", input.employee.esicNumber || "-"],
    ["Pay Date / Ref", `${input.paymentDate || "Pending"} / ${input.paymentRef || "-"}`],
  ];
  empLeft.forEach(([k, v], idx) => {
    const yy = 698 - idx * 12;
    text(40, yy, k, 8, true, "0.35 0.40 0.48");
    text(125, yy, v.slice(0, 34), 8, false);
  });
  empRight.forEach(([k, v], idx) => {
    const yy = 698 - idx * 12;
    text(305, yy, k, 8, true, "0.35 0.40 0.48");
    text(390, yy, v.slice(0, 34), 8, false);
  });

  // Attendance Summary Strip
  rect(30, 608, 535, 30, "0.98 0.97 0.94", "0.90 0.84 0.72");
  text(40, 620, `Calendar Days: ${input.attendance.workingDays}`, 8.5, true);
  text(150, 620, `Present Days: ${input.attendance.presentDays}`, 8.5, true);
  text(255, 620, `Paid Leave: ${input.attendance.paidLeaveDays}`, 8.5, true);
  text(355, 620, `LOP Days: ${input.attendance.lopDays}`, 8.5, true, "0.75 0.15 0.15");
  text(445, 620, `OT Hours: ${input.attendance.overtimeHours} hrs`, 8.5, true);

  // Earnings & Deductions Split Table
  const maxRows = Math.max(input.earnings.length, input.deductions.length, 5);
  const rowH = 14;
  const tableTop = 598;
  const tableHeight = 24 + maxRows * rowH + 22;
  const tableBottom = tableTop - tableHeight;

  rect(30, tableBottom, 535, tableHeight, undefined, "0.80 0.84 0.89");
  rect(30, tableTop - 22, 535, 22, "0.06 0.14 0.32");
  line(297.5, tableBottom, 297.5, tableTop, "0.75 0.80 0.86");

  text(40, tableTop - 14, "EARNINGS", 9, true, "1 1 1");
  text(230, tableTop - 14, "AMOUNT", 9, true, "1 1 1");
  text(308, tableTop - 14, "DEDUCTIONS", 9, true, "1 1 1");
  text(495, tableTop - 14, "AMOUNT", 9, true, "1 1 1");

  for (let i = 0; i < maxRows; i++) {
    const yy = tableTop - 35 - i * rowH;
    const e = input.earnings[i];
    const d = input.deductions[i];
    if (e) {
      text(40, yy, e.label.slice(0, 30), 8.5);
      text(225, yy, fmtCurrency(e.amount), 8.5);
    }
    if (d) {
      text(308, yy, d.label.slice(0, 30), 8.5);
      text(490, yy, fmtCurrency(d.amount), 8.5);
    }
  }

  // Table Totals Row
  rect(30, tableBottom, 535, 22, "0.94 0.96 0.98", "0.80 0.84 0.89");
  text(40, tableBottom + 7, "Gross Earnings", 9, true);
  text(220, tableBottom + 7, fmtCurrency(input.grossEarnings), 9, true);
  text(308, tableBottom + 7, "Total Deductions", 9, true);
  text(485, tableBottom + 7, fmtCurrency(input.totalDeductions), 9, true);

  // Net Pay Highlight Banner
  const netTop = tableBottom - 12;
  rect(30, netTop - 44, 535, 44, "0.92 0.98 0.94", "0.45 0.78 0.56");
  text(42, netTop - 18, `NET PAYABLE: ${fmtCurrency(input.netPay)}`, 12, true, "0.04 0.42 0.22");
  text(42, netTop - 34, `In Words: ${amountInIndianWords(input.netPay)}`, 8.5, true, "0.10 0.25 0.16");

  // Employer Contributions + YTD Totals + Loan Balance
  const ytdTop = netTop - 56;
  rect(30, ytdTop - 92, 260, 92, undefined, "0.82 0.85 0.90");
  rect(30, ytdTop - 18, 260, 18, "0.94 0.96 0.98");
  text(40, ytdTop - 12, "EMPLOYER CONTRIBUTIONS (CTC)", 8, true);
  input.employerContributions.slice(0, 4).forEach((ec, idx) => {
    const yy = ytdTop - 32 - idx * 14;
    text(40, yy, ec.label, 8);
    text(200, yy, fmtCurrency(ec.amount), 8, true);
  });

  rect(305, ytdTop - 92, 260, 92, undefined, "0.82 0.85 0.90");
  rect(305, ytdTop - 18, 260, 18, "0.94 0.96 0.98");
  text(315, ytdTop - 12, "FINANCIAL YEAR YTD & LOAN SUMMARY", 8, true);
  const ytdRows: Array<[string, string]> = [
    ["YTD Gross Earnings", fmtCurrency(input.ytd.grossEarnings)],
    ["YTD PF (Employee)", fmtCurrency(input.ytd.pfEmployee)],
    ["YTD TDS Deducted", fmtCurrency(input.ytd.tds)],
    ["YTD Net Paid", fmtCurrency(input.ytd.netPay)],
    ["Outstanding Loan Balance", fmtCurrency(input.loanRemainingBalance)],
  ];
  ytdRows.forEach(([k, v], idx) => {
    const yy = ytdTop - 31 - idx * 12;
    text(315, yy, k, 8);
    text(468, yy, v, 8, true);
  });

  text(
    30,
    46,
    "This is a system-generated payslip and does not require a physical signature.",
    7.5,
    false,
    "0.42 0.46 0.52"
  );

  const streamContent = Buffer.from(cmds.join("\n"), "latin1");
  const fileId = crypto.randomBytes(16);

  // Build PDF objects (1 Catalog, 2 Pages, 3 Page, 4 Font F1, 5 Font F2, 6 Content Stream, [7 Encrypt])
  const password = input.password?.trim() || "";
  let encKey: Buffer | null = null;
  let ownerKey: Buffer | null = null;
  let userKey: Buffer | null = null;
  const permissions = -4; // Print & Copy allowed

  if (password.length > 0) {
    ownerKey = computeOwnerKey(password, password);
    encKey = computeEncryptionKey(password, ownerKey, permissions, fileId);
    userKey = computeUserKey(encKey, fileId);
  }

  const streamData = encKey
    ? rc4(objectKey(encKey, 6), streamContent)
    : streamContent;

  const objects: Array<{ num: number; body: Buffer }> = [
    { num: 1, body: Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1") },
    { num: 2, body: Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "latin1") },
    {
      num: 3,
      body: Buffer.from(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
        "latin1"
      ),
    },
    {
      num: 4,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        "latin1"
      ),
    },
    {
      num: 5,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
        "latin1"
      ),
    },
    {
      num: 6,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${streamData.length} >>\nstream\n`, "latin1"),
        streamData,
        Buffer.from("\nendstream", "latin1"),
      ]),
    },
  ];

  if (encKey && ownerKey && userKey) {
    objects.push({
      num: 7,
      body: Buffer.from(
        `<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${permissions} /O <${ownerKey.toString(
          "hex"
        )}> /U <${userKey.toString("hex")}> >>`,
        "latin1"
      ),
    });
  }

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.push(cursor);
    const head = Buffer.from(`${obj.num} 0 obj\n`, "latin1");
    const tail = Buffer.from("\nendobj\n", "latin1");
    chunks.push(head, obj.body, tail);
    cursor += head.length + obj.body.length + tail.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const encryptRef = encKey ? " /Encrypt 7 0 R" : "";
  const idHex = fileId.toString("hex");
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryptRef} /ID [<${idHex}><${idHex}>] >>\nstartxref\n${xrefOffset}\n%%EOF`;

  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));
  return Buffer.concat(chunks);
}

// ==========================================
// 3. ZERO-DEPENDENCY PKZIP ARCHIVE BUILDER
// ==========================================

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(files: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const crc = crc32(file.data);
    const size = file.data.length;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4); // version needed
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8
    localHdr.writeUInt16LE(0, 8); // STORE
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(size, 18);
    localHdr.writeUInt32LE(size, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, file.data);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(0, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(size, 20);
    centralHdr.writeUInt32LE(size, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + size;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

// ==========================================
// 4. GENERIC TABLE PDF & EXCEL WORKBOOK EXPORT
// ==========================================

function escapeXml(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildTableWorkbookXml(
  sheets: Array<{ name: string; headers: string[]; rows: Array<Array<string | number | null>> }>,
  bannerNote?: string
): string {
  const sheetXml = sheets
    .map((s) => {
      const bannerRow = bannerNote
        ? `<Row><Cell ss:StyleID="hdr"><Data ss:Type="String">${escapeXml(bannerNote)}</Data></Cell></Row>`
        : "";
      const hdrRow = `<Row>${s.headers
        .map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
        .join("")}</Row>`;
      const dataRows = s.rows
        .map(
          (r) =>
            `<Row>${r
              .map((val) => {
                const isNum = typeof val === "number" && Number.isFinite(val);
                return `<Cell><Data ss:Type="${isNum ? "Number" : "String"}">${escapeXml(val)}</Data></Cell>`;
              })
              .join("")}</Row>`
        )
        .join("");
      return `<Worksheet ss:Name="${escapeXml(s.name.slice(0, 31))}"><Table>${bannerRow}${hdrRow}${dataRows}</Table></Worksheet>`;
    })
    .join("");

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#1E293B"/><Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/></Style>
 </Styles>
 ${sheetXml}
</Workbook>`;
}

export function buildTablePdf(params: {
  title: string;
  subtitle: string;
  companyName: string;
  companyAddress: string;
  factoryLicenceNumber?: string | null;
  tanOrRegNumber?: string | null;
  headers: string[];
  rows: Array<Array<string | number>>;
  isProvisional?: boolean;
  disclaimer?: string;
  chartBars?: Array<{ label: string; value: number }>;
}): Buffer {
  // Build clean paginated A4 landscape PDF (842 x 595)
  const pageW = 842;
  const pageH = 595;
  const marginX = 24;
  const usableW = pageW - marginX * 2;
  const colW = usableW / Math.max(1, params.headers.length);
  const rowsPerPage = 24;
  const pagesData: Array<Array<Array<string | number>>> = [];
  for (let i = 0; i < Math.max(1, params.rows.length); i += rowsPerPage) {
    pagesData.push(params.rows.slice(i, i + rowsPerPage));
  }

  const pageStreams: string[] = [];
  for (let pIdx = 0; pIdx < pagesData.length; pIdx++) {
    const cmds: string[] = [];
    const text = (x: number, y: number, s: string, size = 8, bold = false, rgb = "0.08 0.12 0.20") => {
      cmds.push(
        `BT /${bold ? "F2" : "F1"} ${size} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${escPdfText(s)}) Tj ET`
      );
    };
    const rect = (x: number, y: number, w: number, h: number, fillRgb?: string, strokeRgb?: string) => {
      cmds.push("q");
      if (fillRgb) cmds.push(`${fillRgb} rg`);
      if (strokeRgb) cmds.push(`${strokeRgb} RG 0.5 w`);
      cmds.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re`);
      if (fillRgb && strokeRgb) cmds.push("B");
      else if (fillRgb) cmds.push("f");
      else cmds.push("S");
      cmds.push("Q");
    };

    if (params.isProvisional) {
      rect(marginX, pageH - 36, usableW, 20, "0.99 0.90 0.85", "0.85 0.25 0.15");
      text(
        marginX + 12,
        pageH - 29,
        "PROVISIONAL PREVIEW (FROM UNLOCKED / DRAFT PAYROLL) — NOT FINAL STATUTORY FILING DATA",
        8.5,
        true,
        "0.75 0.15 0.10"
      );
    }

    const topY = params.isProvisional ? pageH - 44 : pageH - 22;
    rect(marginX, topY - 46, usableW, 46, "0.96 0.98 1.00", "0.80 0.85 0.90");
    text(marginX + 10, topY - 15, `${params.companyName.toUpperCase()} — ${params.title}`, 11, true, "0.06 0.14 0.32");
    text(marginX + 10, topY - 28, `${params.subtitle} | ${params.companyAddress}`, 7.5, false, "0.35 0.40 0.48");
    text(
      marginX + 10,
      topY - 39,
      `Factory Licence: ${params.factoryLicenceNumber || "-"} | Reg/Ref: ${params.tanOrRegNumber || "-"} | Page ${pIdx + 1}/${pagesData.length}`,
      7.5,
      false,
      "0.35 0.40 0.48"
    );

    const hdrY = topY - 68;
    rect(marginX, hdrY, usableW, 18, "0.06 0.14 0.32");
    params.headers.forEach((h, cIdx) => {
      const maxChars = Math.max(6, Math.floor((colW - 6) / 4.2));
      text(marginX + 4 + cIdx * colW, hdrY + 5, String(h).slice(0, maxChars), 7, true, "1 1 1");
    });

    const pageRows = pagesData[pIdx];
    const maxRowsWithChart = pIdx === 0 && params.chartBars && params.chartBars.length > 0 ? Math.min(pageRows.length, 17) : pageRows.length;
    pageRows.slice(0, maxRowsWithChart).forEach((row, rIdx) => {
      const ry = hdrY - 15 - rIdx * 15;
      rect(marginX, ry, usableW, 15, rIdx % 2 === 0 ? "1 1 1" : "0.97 0.98 0.99", "0.88 0.90 0.93");
      row.forEach((cell, cIdx) => {
        const maxChars = Math.max(6, Math.floor((colW - 6) / 4.0));
        text(marginX + 4 + cIdx * colW, ry + 4, String(cell ?? "").slice(0, maxChars), 6.8, false);
      });
    });

    if (pIdx === 0 && params.chartBars && params.chartBars.length > 0) {
      const bars = params.chartBars.slice(0, 12);
      const maxVal = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
      const chartY = 36;
      const chartH = 74;
      rect(marginX, chartY, usableW, chartH + 22, "0.98 0.99 1", "0.82 0.85 0.90");
      text(marginX + 8, chartY + chartH + 10, "VISUAL CHART SUMMARY", 7.5, true, "0.06 0.14 0.32");
      const slotW = (usableW - 24) / bars.length;
      bars.forEach((b, idx) => {
        const bh = Math.max(3, Math.round((Math.abs(b.value) / maxVal) * (chartH - 18)));
        const bx = marginX + 12 + idx * slotW + 4;
        const bw = Math.max(8, slotW - 10);
        rect(bx, chartY + 14, bw, bh, "0.85 0.47 0.02");
        text(bx, chartY + 4, String(b.label).slice(0, 9), 6, false, "0.25 0.30 0.38");
      });
    }

    text(
      marginX,
      18,
      params.disclaimer ||
        "Generated from verified HR, payroll & operational records.",
      7,
      false,
      "0.40 0.44 0.50"
    );
    pageStreams.push(cmds.join("\n"));
  }

  // Construct minimal multi-page PDF 1.4
  const objs: Array<{ num: number; body: Buffer }> = [];
  const pageObjNums: number[] = [];
  // 1 = Catalog, 2 = Pages, 3 = F1, 4 = F2
  let nextNum = 5;
  for (const ps of pageStreams) {
    const contentNum = nextNum++;
    const pageNum = nextNum++;
    pageObjNums.push(pageNum);
    const streamBuf = Buffer.from(ps, "latin1");
    objs.push({
      num: contentNum,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${streamBuf.length} >>\nstream\n`, "latin1"),
        streamBuf,
        Buffer.from("\nendstream", "latin1"),
      ]),
    });
    objs.push({
      num: pageNum,
      body: Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`,
        "latin1"
      ),
    });
  }

  const allObjs: Array<{ num: number; body: Buffer }> = [
    { num: 1, body: Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1") },
    {
      num: 2,
      body: Buffer.from(
        `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>`,
        "latin1"
      ),
    },
    {
      num: 3,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        "latin1"
      ),
    },
    {
      num: 4,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
        "latin1"
      ),
    },
    ...objs,
  ];
  allObjs.sort((a, b) => a.num - b.num);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;
  for (const o of allObjs) {
    offsets.push(cursor);
    const h = Buffer.from(`${o.num} 0 obj\n`, "latin1");
    const t = Buffer.from("\nendobj\n", "latin1");
    chunks.push(h, o.body, t);
    cursor += h.length + o.body.length + t.length;
  }
  const xrefPos = cursor;
  const xref = [`xref\n0 ${allObjs.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xref.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(
    Buffer.from(
      xref.join("") +
        `trailer\n<< /Size ${allObjs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`,
      "latin1"
    )
  );
  return Buffer.concat(chunks);
}
