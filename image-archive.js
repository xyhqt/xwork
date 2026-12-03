// ZIP "store" format: image bytes stay unchanged, with no external dependency.
(() => {
    const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
        for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        return value >>> 0;
    });
    function crc32(bytes) {
        let crc = 0xffffffff;
        for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
    }
    async function createZip(files) {
        const local = [], central = [];
        let offset = 0, centralSize = 0;
        const now = new Date();
        const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
        for (const file of files) {
            const name = new TextEncoder().encode(file.name);
            const bytes = new Uint8Array(await file.blob.arrayBuffer());
            const crc = crc32(bytes);
            const header = new Uint8Array(30), view = new DataView(header.buffer);
            view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
            view.setUint16(10, time, true); view.setUint16(12, date, true); view.setUint32(14, crc, true);
            view.setUint32(18, bytes.length, true); view.setUint32(22, bytes.length, true); view.setUint16(26, name.length, true);
            local.push(header, name, bytes);
            const entry = new Uint8Array(46), meta = new DataView(entry.buffer);
            meta.setUint32(0, 0x02014b50, true); meta.setUint16(4, 20, true); meta.setUint16(6, 20, true);
            meta.setUint16(8, 0x800, true); meta.setUint16(12, time, true); meta.setUint16(14, date, true);
            meta.setUint32(16, crc, true); meta.setUint32(20, bytes.length, true); meta.setUint32(24, bytes.length, true);
            meta.setUint16(28, name.length, true); meta.setUint32(42, offset, true);
            central.push(entry, name); centralSize += entry.length + name.length;
            offset += header.length + name.length + bytes.length;
        }
        const end = new Uint8Array(22), view = new DataView(end.buffer);
        view.setUint32(0, 0x06054b50, true); view.setUint16(8, files.length, true); view.setUint16(10, files.length, true);
        view.setUint32(12, centralSize, true); view.setUint32(16, offset, true);
        return new Blob([...local, ...central, end], { type: 'application/zip' });
    }
    globalThis.XworkImageArchive = { createZip };
})();

