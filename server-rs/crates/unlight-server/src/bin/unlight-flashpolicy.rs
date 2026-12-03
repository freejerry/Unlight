//! The Flash socket policy server of `app/server/script/Perl_xinetd`: xinetd ran
//! `in.flashpolicyd.pl --file=flashpolicy.xml` once per connection on port 11999.
//! One request is read up to its NUL byte; `<policy-file-request/>` is answered with
//! the file, anything else gets nothing, and the connection is closed either way.

use clap::Parser;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Parser)]
#[command(about = "Flash socket policy file server (in.flashpolicyd.pl behind xinetd)")]
struct Args {
    /// The policy file (`app/server/script/flashpolicy.xml`).
    #[arg(long)]
    file: String,
    /// `port` of flashpolicyd.xinet.
    #[arg(short, long, default_value_t = 11999)]
    port: u16,
    #[arg(long, default_value = "0.0.0.0")]
    bind: String,
}

/// The checks and read of in.flashpolicyd.pl, in its order.
fn load(file: &str) -> anyhow::Result<Vec<u8>> {
    let path = std::path::Path::new(file);
    anyhow::ensure!(path.is_file(), "No such file: '{file}'");
    anyhow::ensure!(std::fs::metadata(path)?.len() < 10_000, "File probably too large to be a policy file: '{file}'");
    let content = std::fs::read(path).map_err(|e| anyhow::anyhow!("Can't open '{file}': {e}"))?;
    anyhow::ensure!(content.windows(19).any(|w| w == b"cross-domain-policy"), "Not a valid policy file: '{file}'");
    Ok(content)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let listener = TcpListener::bind((args.bind.as_str(), args.port)).await?;
    let file = std::sync::Arc::new(args.file);
    loop {
        // xinetd keeps listening when one accept fails.
        let Ok((mut sock, _)) = listener.accept().await else { continue };
        let file = file.clone();
        tokio::spawn(async move {
            // xinetd starts the script for each connection, so the file is read
            // and checked again each time; a `die` closes without an answer.
            let content = match load(&file) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("{e}");
                    return;
                }
            };
            // `$/ = NUL; <STDIN>; chomp`: everything up to the first NUL (or the end of the input).
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            loop {
                match sock.read(&mut byte).await {
                    Ok(1) if byte[0] != 0 => request.push(byte[0]),
                    _ => break,
                }
            }
            if request == b"<policy-file-request/>" {
                let _ = sock.write_all(&content).await;
            }
            let _ = sock.shutdown().await;
        });
    }
}
