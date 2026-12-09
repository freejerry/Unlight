# Ruby and Rust on one memcached

The Rust services store CACHE values as Dalli 2.0.5 does: `Marshal.dump` with flag 1, under the
`MEMCACHE_OPTIONS` namespace. These scripts check that on the cmd-cov stage (`../cmd-cov/stage.sh`):

- `rust-on-ruby-mc.sh` restarts the Rust copy (cx, offset 8700) on the Ruby stage's memcached
  (`MEMCACHE_CONFIG` of cr) with `UNLIGHT_MEMCACHE_NAMESPACE=legacy-server` (the stage's namespace; the
  original's is `unlight`, the Rust default).
- `share.sh bytes TAG PORT FLAGS --send ...` runs a case on Ruby alone and dumps every cached item
  (`mcdump.py`), flushes, runs it on Rust alone and dumps again; `mcdiff.py` compares the items key by key.
- `share.sh ruby-first|rust-first ...` runs the case on one side and then the other without a flush in
  between, so the second side reads what the first one cached; the replies are compared as in `run.sh`.

PERCENT_CASH's key holds the Ruby source directory (`File.dirname(__FILE__)`): Rust takes it from `UNLIGHT_RUBY_SRC_DIR` (set by `rust-on-ruby-mc.sh`); `mcdiff.py` still compares the key under one name for runs without it.
