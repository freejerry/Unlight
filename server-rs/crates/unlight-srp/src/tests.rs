use super::*;
use serde_json::Value;

fn vectors() -> Value {
    serde_json::from_str(include_str!("../../../fixtures/srp_vectors.json")).unwrap()
}

#[test]
fn k_matches_ruby() {
    assert_eq!(to_hex(Srp::new().k()), vectors()["k"].as_str().unwrap());
}

#[test]
fn hex2array_matches_ruby() {
    for case in vectors()["hex2array"].as_array().unwrap() {
        let input = case[0].as_str().unwrap();
        let want: Vec<u8> = case[1].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as u8).collect();
        assert_eq!(hex2array(input), want, "hex2array({input:?})");
    }
}

#[test]
fn full_handshake_matches_ruby() {
    let srp = Srp::new();
    for c in vectors()["cases"].as_array().unwrap() {
        let s = |k: &str| c[k].as_str().unwrap().to_string();
        let x = srp.private_key(&s("user"), &s("pass"), &s("salt"));
        assert_eq!(x, s("x"));
        let v = srp.verifier(&x);
        assert_eq!(v, s("v"));
        let a_pub = srp.client_public_key(&s("a"));
        assert_eq!(a_pub, s("A"));
        let b_pub = srp.server_public_key(&s("b"), &v);
        assert_eq!(b_pub, s("B"));
        assert_eq!(srp.compute_u(&a_pub, &b_pub), s("u"));
        let sess = srp.session_key(&a_pub, &b_pub, &v, &s("b"));
        assert_eq!(sess, s("S"));
        // The client derives the same S.
        assert_eq!(srp.client_session_key(&b_pub, &x, &s("a"), &a_pub), sess);
        let strong = srp.strong_key(&sess);
        assert_eq!(strong, s("strong"));
        let m = srp.matcher(&a_pub, &b_pub, s("user").as_bytes(), &s("salt"), &strong);
        assert_eq!(m, s("matcher"));
        assert_eq!(srp.cert(&a_pub, &m, &strong), s("cert"));
    }

}
