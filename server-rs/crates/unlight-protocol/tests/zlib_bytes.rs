//! Compressed commands must be the bytes Ruby's `Zlib::Deflate.deflate(data)` gives (zlib, default level).
use std::io::Write;

#[test]
fn deflate_matches_ruby_zlib() {
    let mut d: Vec<u8> = (0..3000u64).map(|i| ((i * i * 31 + i / 7) % 251) as u8).collect();
    d.extend("unlight story text ".repeat(200).bytes());
    let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(&d).unwrap();
    let z = e.finish().unwrap();
    let mut c = flate2::Crc::new();
    c.update(&z);
    // ruby -rzlib -e 'z = Zlib::Deflate.deflate(d); p [z.size, Zlib.crc32(z)]'
    assert_eq!((z.len(), c.sum()), (1873, 3980219244));
}
