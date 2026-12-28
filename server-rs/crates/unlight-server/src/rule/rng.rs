//! Ruby 2.7's default random generator (MT19937 with `init_by_array`), so
//! duels replayed with the same `srand` seed draw the same numbers as the
//! original: `rand(n)`, `rand`, `Array#shuffle` and `Array#sample`.

const N: usize = 624;
const M: usize = 397;

#[derive(Clone)]
pub struct RubyRandom {
    mt: [u32; N],
    i: usize,
    /// Draw from the process generator (`Kernel#rand`) instead of this state.
    shared: bool,
}

impl RubyRandom {
    /// `srand(seed)` for a non-negative seed.
    pub(crate) fn quest(seed: Option<u64>) -> Self {
        Self::new(seed.unwrap_or_else(|| kernel_below(u64::MAX)))
    }

    pub(crate) fn snapshot(&self) -> anyhow::Result<(&[u32], usize)> {
        anyhow::ensure!(!self.shared, "shared random generator cannot be checkpointed");
        Ok((&self.mt, self.i))
    }

    pub(crate) fn from_snapshot(mt: Vec<u32>, i: usize) -> anyhow::Result<Self> {
        anyhow::ensure!(i <= N, "invalid random generator cursor");
        let mt = mt.try_into().map_err(|_| anyhow::anyhow!("invalid random generator state"))?;
        Ok(Self { mt, i, shared: false })
    }

    pub fn new(seed: u64) -> Self {
        let mut key: Vec<u32> = Vec::new();
        let mut s = seed;
        while s > 0 {
            key.push(s as u32);
            s >>= 32;
        }
        if key.is_empty() {
            key.push(0);
        }
        let mut r = Self { mt: [0; N], i: N, shared: false };
        // Ruby 2.7's rand_init seeds a one-word key with init_genrand.
        if key.len() == 1 {
            r.init_genrand(key[0]);
        } else {
            r.init_by_array(&key);
        }
        r
    }

    fn init_genrand(&mut self, s: u32) {
        self.mt[0] = s;
        for j in 1..N {
            let prev = self.mt[j - 1];
            self.mt[j] = 1812433253u32.wrapping_mul(prev ^ (prev >> 30)).wrapping_add(j as u32);
        }
        self.i = N;
    }

    fn init_by_array(&mut self, key: &[u32]) {
        self.init_genrand(19650218);
        let (mut i, mut j) = (1usize, 0usize);
        let mut k = N.max(key.len());
        while k > 0 {
            let prev = self.mt[i - 1];
            self.mt[i] = (self.mt[i] ^ (prev ^ (prev >> 30)).wrapping_mul(1664525))
                .wrapping_add(key[j])
                .wrapping_add(j as u32);
            i += 1;
            j += 1;
            if i >= N {
                self.mt[0] = self.mt[N - 1];
                i = 1;
            }
            if j >= key.len() {
                j = 0;
            }
            k -= 1;
        }
        k = N - 1;
        while k > 0 {
            let prev = self.mt[i - 1];
            self.mt[i] = (self.mt[i] ^ (prev ^ (prev >> 30)).wrapping_mul(1566083941)).wrapping_sub(i as u32);
            i += 1;
            if i >= N {
                self.mt[0] = self.mt[N - 1];
                i = 1;
            }
            k -= 1;
        }
        self.mt[0] = 0x8000_0000;
        self.i = N;
    }

    fn next_state(&mut self) {
        let mix = |u: u32, v: u32| (u & 0x8000_0000) | (v & 0x7fff_ffff);
        let twist = |u: u32, v: u32| (mix(u, v) >> 1) ^ if v & 1 != 0 { 0x9908_b0df } else { 0 };
        for k in 0..N {
            self.mt[k] = self.mt[(k + M) % N] ^ twist(self.mt[k], self.mt[(k + 1) % N]);
        }
        self.i = 0;
    }

    pub fn genrand_int32(&mut self) -> u32 {
        if self.shared {
            return kernel().as_mut().unwrap().genrand_int32();
        }
        if self.i >= N {
            self.next_state();
        }
        let mut y = self.mt[self.i];
        self.i += 1;
        y ^= y >> 11;
        y ^= (y << 7) & 0x9d2c_5680;
        y ^= (y << 15) & 0xefc6_0000;
        y ^ (y >> 18)
    }

    /// `rand` (a float in [0, 1)).
    pub fn float(&mut self) -> f64 {
        let a = (self.genrand_int32() >> 5) as f64;
        let b = (self.genrand_int32() >> 6) as f64;
        (a * 67108864.0 + b) / 9007199254740992.0
    }

    /// `limited_rand(limit)`: uniform in `0..=limit`.
    fn limited(&mut self, limit: u64) -> u64 {
        if limit == 0 {
            return 0;
        }
        let mut mask = limit;
        for s in [1, 2, 4, 8, 16, 32] {
            mask |= mask >> s;
        }
        'retry: loop {
            let mut val: u64 = 0;
            for i in (0..2).rev() {
                if (mask >> (i * 32)) & 0xffff_ffff != 0 {
                    val |= (self.genrand_int32() as u64) << (i * 32);
                    val &= mask;
                    if limit < val {
                        continue 'retry;
                    }
                }
            }
            return val;
        }
    }

    /// `rand(n)` for `n > 0` (`rand(0)` is a float in Ruby; callers never use it).
    pub fn below(&mut self, n: u64) -> u64 {
        self.limited(n - 1)
    }

    /// `Array#shuffle!`.
    pub fn shuffle<T>(&mut self, a: &mut [T]) {
        let mut i = a.len();
        while i > 0 {
            let j = self.below(i as u64) as usize;
            i -= 1;
            a.swap(i, j);
        }
    }

    /// `Array#sample` (one element).
    pub fn sample<'a, T>(&mut self, a: &'a [T]) -> Option<&'a T> {
        if a.is_empty() {
            return None;
        }
        let i = self.below(a.len() as u64) as usize;
        a.get(i)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_ruby_2_7() {
        // ruby -e 'srand(2026); p rand(10), rand(100), rand, [1,2,3,4,5].shuffle, [1,2,3].sample, rand(2**40), rand(1)'
        let mut r = RubyRandom::new(2026);
        assert_eq!(r.below(10), 1);
        assert_eq!(r.below(100), 6);
        assert_eq!(r.float(), 0.4130117368786672);
        let mut a = [1, 2, 3, 4, 5];
        r.shuffle(&mut a);
        assert_eq!(a, [3, 4, 2, 1, 5]);
        assert_eq!(r.sample(&[1, 2, 3]), Some(&1));
        assert_eq!(r.below(1 << 40), 559592919478);
        assert_eq!(r.below(1), 0);
        // Two-word seeds go through init_by_array.
        assert_eq!(RubyRandom::new((1 << 40) + 7).below(1000), 218);
    }
}

/// The process generator behind `Kernel#rand`, shared by the duels. With the
/// test aid `UNLIGHT_KERNEL_SRAND=N` every received command starts it over from
/// seed N (the twin of `srand(N)` before each command of the original's
/// `do_command`, tools/compare/kernel-srand), otherwise it is seeded randomly.
static KERNEL: std::sync::Mutex<Option<RubyRandom>> = std::sync::Mutex::new(None);

/// Reseed at a received command when `UNLIGHT_KERNEL_SRAND` is set.
pub fn kernel_reseed() {
    static SEED: std::sync::OnceLock<Option<u64>> = std::sync::OnceLock::new();
    if let Some(n) = *SEED.get_or_init(|| std::env::var("UNLIGHT_KERNEL_SRAND").ok().and_then(|v| v.parse().ok())) {
        *KERNEL.lock().unwrap() = Some(RubyRandom::new(n));
    }
}

/// Start the generator over from seed N now (a narrower test aid's `srand`).
pub fn kernel_srand(n: u64) {
    *KERNEL.lock().unwrap() = Some(RubyRandom::new(n));
}

/// The process generator, randomly seeded at first use like Ruby's default
/// `Random` at start.
fn kernel() -> std::sync::MutexGuard<'static, Option<RubyRandom>> {
    let mut k = KERNEL.lock().unwrap();
    if k.is_none() {
        *k = Some(RubyRandom::new(rand::random()));
    }
    k
}

/// The generator of a new duel. The original's duels draw from the one
/// process `Kernel#rand` (`rand`, `shuffle`, `sample`), together with every
/// other draw of the server and every other duel of the process, so a duel
/// shares the process generator; `seed` (UNLIGHT_DUEL_SEED and the like, test
/// aids) gives the duel its own.
pub fn duel_rng(seed: Option<u64>) -> RubyRandom {
    match seed {
        Some(s) => RubyRandom::new(s),
        None => {
            let mut r = RubyRandom::new(0);
            r.shared = true;
            r
        }
    }
}

/// `Kernel#rand(n)` for a positive integer n.
pub fn kernel_below(n: u64) -> u64 {
    kernel().as_mut().unwrap().below(n)
}

/// `Kernel#rand` without a bound (also `Kernel#rand(0)`).
pub(crate) fn kernel_float() -> f64 {
    kernel().as_mut().unwrap().float()
}
