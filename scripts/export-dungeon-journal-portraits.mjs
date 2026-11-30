import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const addon = process.argv[2];
if (!addon) throw new Error("Pass the ForeverDungeonJournal addon directory");
const source = readFileSync(join(addon, "Data", "Bosses.lua"), "utf8");
const table = source.match(/FDJ\.STATIC_DISPLAY_IDS\s*=\s*\{([\s\S]*?)\}/)?.[1];
if (!table) throw new Error("No static boss portrait map found");
const pairs = [...table.matchAll(/\[(\d+)\]\s*=\s*(\d+)/g)].map((match) => [Number(match[1]), Number(match[2])]);
const displays = [...new Set(pairs.map(([, display]) => display))].filter((display) => existsSync(join(addon, "Media", "Portraits", `${display}.tga`))).sort((a, b) => a - b);
if (!displays.length) throw new Error("No Dungeon Journal portraits found");

const tile = 64;
const columns = Math.ceil(Math.sqrt(displays.length));
const rows = Math.ceil(displays.length / columns);
const width = columns * tile;
const height = rows * tile;
const pixels = Buffer.alloc(width * height * 4);
for (const [index, display] of displays.entries()) {
  const tga = readFileSync(join(addon, "Media", "Portraits", `${display}.tga`));
  if (tga[2] !== 2 || tga.readUInt16LE(12) !== tile || tga.readUInt16LE(14) !== tile || tga[16] !== 32) throw new Error(`Unsupported portrait ${display}`);
  const offset = 18 + tga[0];
  for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
    const input = offset + ((tile - 1 - y) * tile + x) * 4;
    const output = (((Math.floor(index / columns) * tile + y) * width) + (index % columns) * tile + x) * 4;
    pixels[output] = tga[input + 2];
    pixels[output + 1] = tga[input + 1];
    pixels[output + 2] = tga[input];
    pixels[output + 3] = tga[input + 3];
  }
}

const crcTable = Array.from({ length: 256 }, (_, i) => {
  let value = i;
  for (let n = 0; n < 8; n++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([name, data])) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, name, data, checksum]);
}
const scanlines = Buffer.alloc(height * (width * 4 + 1));
for (let y = 0; y < height; y++) pixels.copy(scanlines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(width, 0);
ihdr.writeUInt32BE(height, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(scanlines, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
const imagePath = join("public", "loot", "boss-portraits.png");
mkdirSync(join("public", "loot"), { recursive: true });
writeFileSync(imagePath, png);
const byDisplay = new Map(displays.map((display, index) => [display, index]));
const portraits = Object.fromEntries(pairs.flatMap(([npc, display]) => byDisplay.has(display) ? [[npc, byDisplay.get(display)]] : []));
writeFileSync(join("src", "bossPortraits.json"), JSON.stringify({ columns, rows, portraits }));
process.stdout.write(`Wrote ${Object.keys(portraits).length} NPC portraits from ${displays.length} images (${width}×${height}, ${png.length} bytes)\n`);
