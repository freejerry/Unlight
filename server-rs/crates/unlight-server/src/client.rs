//! Minimal client speaking the original protocol, for tests and tools.

use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use unlight_protocol::{encode_client_frame, Crypt, Inbound, ServerFrameDecoder};

pub struct Client {
    stream: TcpStream,
    decoder: ServerFrameDecoder,
    pub crypt: Crypt,
}

impl Client {
    pub async fn connect(addr: &str) -> anyhow::Result<Self> {
        Ok(Self { stream: TcpStream::connect(addr).await?, decoder: ServerFrameDecoder::new(), crypt: Crypt::none() })
    }

    /// Send a client payload (`Request::encode()`).
    /// Like `connect`, with a small receive buffer (set before the handshake, so the window stays small).
    pub async fn connect_small_rcvbuf(addr: &str, bytes: u32) -> anyhow::Result<Self> {
        let a: std::net::SocketAddr = tokio::net::lookup_host(addr).await?.next().ok_or_else(|| anyhow::anyhow!("no address"))?;
        let sock = if a.is_ipv4() { tokio::net::TcpSocket::new_v4()? } else { tokio::net::TcpSocket::new_v6()? };
        sock.set_recv_buffer_size(bytes)?;
        Ok(Self { stream: sock.connect(a).await?, decoder: ServerFrameDecoder::new(), crypt: Crypt::none() })
    }

    /// Half-close: no more data from this side, the socket stays open (and unread).
    pub async fn shutdown_write(&mut self) -> anyhow::Result<()> {
        self.stream.shutdown().await?;
        Ok(())
    }

    pub async fn send(&mut self, payload: &[u8]) -> anyhow::Result<()> {
        self.stream.write_all(&encode_client_frame(payload, &self.crypt)).await?;
        Ok(())
    }

    pub async fn send_raw(&mut self, bytes: &[u8]) -> anyhow::Result<()> {
        self.stream.write_all(bytes).await?;
        Ok(())
    }

    /// Next server command, or `None` on timeout / close.
    pub async fn recv(&mut self, timeout: Duration) -> anyhow::Result<Option<Inbound>> {
        let deadline = tokio::time::Instant::now() + timeout;
        let mut buf = [0u8; 8192];
        loop {
            if let Some(f) = self.decoder.next(&self.crypt) {
                return f.map(Some).map_err(|raw| anyhow::anyhow!("bad frame {raw:02x?}"));
            }
            match tokio::time::timeout_at(deadline, self.stream.read(&mut buf)).await {
                Err(_) => return Ok(None),
                Ok(Ok(0)) => return Ok(None),
                Ok(Ok(n)) => self.decoder.push(&buf[..n]),
                Ok(Err(e)) => return Err(e.into()),
            }
        }
    }

    /// True once the server has closed the connection.
    pub async fn is_closed(&mut self, timeout: Duration) -> bool {
        let mut buf = [0u8; 1];
        matches!(tokio::time::timeout(timeout, self.stream.read(&mut buf)).await, Ok(Ok(0)) | Ok(Err(_)))
    }
}
