/**
 * PIX BR Code (EMV QR) payload generator.
 *
 * Implements the BRB (Banco Central do Brasil) "BR Code" spec for PIX
 * Static QR Codes. The payload is EMV MPM-compliant:
 *   00 -> Payload Format Indicator (01)
 *   01 -> Point of Initiation Method (12 = static, all-merchants)
 *   26 -> Merchant Account Information (sub-IDs 00..)
 *   52 -> Merchant Category Code (0000)
 *   53 -> Transaction Currency (986 = BRL)
 *   54 -> Transaction Amount (only if fixed)
 *   58 -> Country Code (BR)
 *   59 -> Merchant Name
 *   60 -> Merchant City
 *   62 -> Additional Data (sub-ID 05 = reference label)
 *   63 -> CRC16-CCITT (false-positive resistant)
 *
 * This is generated SERVER-SIDE so the merchant key never touches the client.
 *
 * References:
 *  - BCB PIX BR Code v1.0 (https://www.bcb.gov.br/estabilidadefinanceira/pix)
 *  - EMV QR Code Specification for Merchant-Presented Mode (MPM)
 */

export type PixKeyType = "CPF" | "CNPJ" | "EMAIL" | "PHONE" | "RANDOM";

export interface PixParams {
  pixKey: string;
  pixKeyType: PixKeyType;
  merchantName: string;
  merchantCity: string;
  amountBRL?: number; // e.g. 25.00. If omitted -> dynamic amount (payer chooses)
  externalRef?: string; // shows up in payer's bank statement as "reference"
}

/** EMV TLV: ID + 2-digit length + value */
function tlv(id: string, value: string): string {
  const len = value.length.toString().padStart(2, "0");
  return `${id}${len}${value}`;
}

/** Strip non-ASCII and uppercase per EMV spec (Merchant Name / City / Reference). */
function cleanAscii(input: string, maxLen: number): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

/** CRC16-CCITT (False-Positive Resistant, poly 0x1021, init 0xFFFF) — required by BR Code. */
function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Build the full BR Code string for a static PIX QR.
 * Suitable for direct use as input to a QR-code renderer (e.g. `qrcode` package).
 */
export function buildPixPayload(p: PixParams): string {
  // --- Merchant Account Info (ID 26) ---
  // GUI (00) for default BRB domain: br.gov.bcb.pix
  const gui = tlv("00", "br.gov.bcb.pix");
  // Key (01): the PIX key value, raw (no cleaning — keys can be CPF digits, email, etc.)
  const key = tlv("01", p.pixKey);
  let merchantAccount = gui + key;

  // If amount is fixed, we don't need to add anything else to merchant account
  // (the amount goes in field 54). For dynamic amount (no field 54), the payer
  // will be prompted by their bank app to enter the amount.

  const merchantAccountField = tlv("26", merchantAccount);

  // --- Additional Data (ID 62) ---
  // Reference Label (sub-ID 05): shows up in payee's bank statement
  let additionalData = "";
  if (p.externalRef) {
    const ref = cleanAscii(p.externalRef, 25);
    additionalData = tlv("05", ref);
  } else {
    additionalData = tlv("05", "***");
  }
  const additionalDataField = tlv("62", additionalData);

  // --- Assemble payload (without CRC) ---
  const parts: string[] = [
    tlv("00", "01"), // Payload Format Indicator
    tlv("01", "12"), // Point of Initiation Method (static)
    merchantAccountField,
    tlv("52", "0000"), // Merchant Category Code
    tlv("53", "986"), // Currency: BRL (ISO 4217 = 986)
  ];

  if (typeof p.amountBRL === "number" && !Number.isNaN(p.amountBRL) && p.amountBRL > 0) {
    // Amount must have up to 2 decimal places, no thousands sep
    const amountStr = p.amountBRL.toFixed(2);
    parts.push(tlv("54", amountStr));
  }

  parts.push(tlv("58", "BR")); // Country
  parts.push(tlv("59", cleanAscii(p.merchantName, 25))); // Merchant Name
  parts.push(tlv("60", cleanAscii(p.merchantCity, 15))); // Merchant City
  parts.push(additionalDataField);

  // --- CRC field 63 (placeholder "6304" + computed CRC of everything before) ---
  const partial = parts.join("") + "6304";
  const crc = crc16(partial);
  return partial + crc;
}

/** Validate the BR Code by re-checking the CRC. */
export function verifyPixPayload(payload: string): boolean {
  const m = payload.match(/^(.*)6304([0-9A-F]{4})$/);
  if (!m) return false;
  const [, body, checksum] = m;
  return crc16(body + "6304") === checksum;
}
