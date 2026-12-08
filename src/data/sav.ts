// SPSS .sav 的測量尺度（名義／次序／連續）。
// R 的 haven 套件讀寫 .sav 時不處理測量尺度，所以這裡直接解析檔案字典中的
// 「變數顯示參數」紀錄（record type 7, subtype 11）來讀取與寫入。
import type { Measure } from './model';

interface DisplayRecord {
  /** 每個變數的 measure 欄位在檔案中的位元組位置 */
  offsets: number[];
  little: boolean;
}

function locate(bytes: Uint8Array): DisplayRecord | null {
  if (bytes.length < 180 || String.fromCharCode(...bytes.subarray(0, 4)) !== '$FL2') return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = dv.getInt32(64, true);
  const little = le === 2 || le === 3;
  const i32 = (o: number) => dv.getInt32(o, little);
  let pos = 176;
  let nvars = 0;
  while (pos + 8 <= bytes.length) {
    const rec = i32(pos);
    if (rec === 2) {
      const type = i32(pos + 4);
      const hasLabel = i32(pos + 8);
      const nMissing = i32(pos + 12);
      if (type !== -1) nvars++;
      pos += 32;
      if (hasLabel === 1) {
        const len = i32(pos);
        pos += 4 + Math.ceil(len / 4) * 4;
      }
      pos += Math.abs(nMissing) * 8;
    } else if (rec === 3) {
      const count = i32(pos + 4);
      pos += 8;
      for (let k = 0; k < count; k++) {
        const len = bytes[pos + 8];
        pos += 8 + Math.ceil((len + 1) / 8) * 8;
      }
    } else if (rec === 4) {
      pos += 8 + i32(pos + 4) * 4;
    } else if (rec === 6) {
      pos += 8 + i32(pos + 4) * 80;
    } else if (rec === 7) {
      const subtype = i32(pos + 4);
      const size = i32(pos + 8);
      const count = i32(pos + 12);
      if (subtype === 11 && size === 4 && nvars > 0 && count % nvars === 0) {
        const per = count / nvars;
        if (per === 2 || per === 3) return { offsets: Array.from({ length: nvars }, (_, k) => pos + 16 + k * per * 4), little };
      }
      pos += 16 + size * count;
    } else {
      break; // 999：字典結束
    }
  }
  return null;
}

const FROM: Record<number, Measure> = { 1: 'nominal', 2: 'ordinal', 3: 'continuous' };
const TO: Record<Measure, number> = { nominal: 1, ordinal: 2, continuous: 3 };

/** 讀出每個變數的測量尺度；檔案沒有這項資訊時回傳 null */
export function readSavMeasures(bytes: Uint8Array): (Measure | null)[] | null {
  const rec = locate(bytes);
  if (!rec) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return rec.offsets.map((o) => FROM[dv.getInt32(o, rec.little)] ?? null);
}

/** 把測量尺度寫進 haven 產生的 .sav；回傳是否成功 */
export function writeSavMeasures(bytes: Uint8Array, measures: Measure[]): boolean {
  const rec = locate(bytes);
  if (!rec || rec.offsets.length !== measures.length) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  rec.offsets.forEach((o, i) => dv.setInt32(o, TO[measures[i]], rec.little));
  return true;
}
