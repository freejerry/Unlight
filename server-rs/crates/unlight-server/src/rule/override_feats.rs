//! Skill override (Gregor's skill drain): `override_my_feats` and friends of
//! `CharaCardEvent` (`model/chara_card.rb`).

use super::chara::SPECIAL_STATE_OVERRIDE_SKILL;
use super::{Obj, World, V};

const GREGOR: i64 = 64;

/// One entry of `@override_feats`.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct OverrideFeat {
    pub feat_id: i64,
    pub feat_no: i64,
    pub owner_index: Option<usize>,
    pub foe_index: Option<usize>,
    /// feat_no -> feat id, in insertion order.
    pub other_feats: Vec<(i64, i64)>,
}

impl World {
    fn ov_get(&self, s: usize, i: usize, index: usize) -> Option<&OverrideFeat> {
        self.charas[s][i].override_feats.as_ref()?.iter().find(|e| e.0 == index).map(|e| &e.1)
    }

    /// `@feats.delete(no)`.
    fn feats_delete(&mut self, s: usize, i: usize, no: i64) {
        self.charas[s][i].feats.retain(|f| f.0 != no);
    }

    /// `@feats[no] = id`.
    fn feats_set(&mut self, s: usize, i: usize, no: i64, id: i64) {
        let feats = &mut self.charas[s][i].feats;
        match feats.iter_mut().find(|f| f.0 == no) {
            Some(f) => f.1 = id,
            None => feats.push((no, id)),
        }
    }

    /// `get_feat_ids`: the usable feat ids in inventory order.
    pub(crate) fn get_feat_ids(&self, s: usize, i: usize) -> Vec<i64> {
        let c = &self.charas[s][i];
        c.row.feats.iter().enumerate().map(|(k, f)| self.ov_get(s, i, k).map_or(f.1, |o| o.feat_id)).collect()
    }

    /// `get_feat_nos`.
    pub(crate) fn get_feat_nos(&self, s: usize, i: usize) -> Vec<i64> {
        let c = &self.charas[s][i];
        c.row.feats.iter().enumerate().map(|(k, f)| self.ov_get(s, i, k).map_or(f.0, |o| o.feat_no)).collect()
    }

    /// `delete_feat_hook(f_no)`.
    fn delete_feat_hook(&mut self, s: usize, i: usize, f_no: i64) {
        let o = Obj::Chara(s as u8, i as u8);
        for g in super::defs::list_events_rb("CHARA_FEAT_EVENT_NO", f_no) {
            self.delete_func_hook(o, g);
        }
    }

    /// `regist_feat_hook(f_no)`.
    fn regist_feat_hook(&mut self, s: usize, i: usize, f_no: i64) {
        let o = Obj::Chara(s as u8, i as u8);
        for g in super::defs::list_events_rb("CHARA_FEAT_EVENT_NO", f_no) {
            self.ev(o, g, vec![]);
        }
    }

    /// `get_other_feats(chara_index, feat_id)`: the foe card's other feats.
    fn get_other_feats(&self, s: usize, i: usize, chara_index: usize, feat_id: i64) -> Vec<(i64, i64)> {
        let foe = 1 - self.charas[s][i].owner;
        let mut others: Vec<(i64, i64)> = Vec::new();
        for &(no, id) in &self.charas[foe][chara_index].row.feats {
            if id != feat_id {
                match others.iter_mut().find(|o| o.0 == no) {
                    Some(o) => o.1 = id,
                    None => others.push((no, id)),
                }
            }
        }
        others
    }

    /// `reset_override_feats`.
    pub(crate) fn reset_override_feats(&mut self, s: usize, i: usize) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        if let Some(fi) = self.ov_get(s, i, 3).and_then(|o| o.foe_index) {
            self.reset_override_my_feats(foe, fi);
        }
        if let Some(o) = self.ov_get(s, i, 3) {
            let Some(oi) = o.owner_index else { panic!("no implicit conversion from nil to integer") };
            self.reset_override_my_feats(owner, oi);
        }
        self.charas[s][i].override_feats = Some(Vec::new());
    }

    /// `override_my_feats(index, f_id_src, actor)`.
    pub(crate) fn override_my_feats(&mut self, s: usize, i: usize, index: usize, f_id_src: i64, actor: bool) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        self.charas[s][i].override_feats.get_or_insert_with(Vec::new);
        let mut f_no_src = 0;
        let actor_index = actor.then(|| self.ents[owner].current_chara_card_no.idx());
        let foe_index = match self.cv(s, i, "skill_drain_target_chara_index") {
            V::I(t) => {
                // `foe.chara_cards[index]`: a negative index counts from the end.
                let t = crate::db::live_avatar::ruby_index(self.charas[foe].len(), t)
                    .unwrap_or_else(|| panic!("undefined method `charactor_id' for nil:NilClass"));
                (self.charas[foe][t].row.charactor_id != GREGOR).then_some(t)
            }
            _ => None,
        };
        let mut other_feats: Vec<(i64, i64)> = Vec::new();
        if actor {
            if let Some(fx) = foe_index {
                if !self.charas[s][i].override_feats.as_ref().unwrap().is_empty() {
                    let Some(cur) = self.ov_get(s, i, 3).cloned() else { panic!("undefined method `[]' for nil:NilClass") };
                    if let Some(lent) = cur.foe_index {
                        // Give back what is borrowed at the moment.
                        if self.charas[s][i].special_status[SPECIAL_STATE_OVERRIDE_SKILL][1] > 0 {
                            self.reset_override_my_feats(foe, lent);
                            for (no, _) in &cur.other_feats {
                                self.feats_delete(s, i, *no);
                            }
                        }
                        other_feats = self.get_other_feats(s, i, fx, f_id_src);
                    }
                }
            }
        } else {
            for _ in 0..self.charas[s][i].override_feats.as_ref().unwrap().len() {
                self.reset_override_my_feats(s, i);
            }
        }
        if index < self.charas[s][i].row.feats.len() {
            let f_no_dist = self.get_feat_nos(s, i)[index];
            f_no_src = super::live::feat(&self.m, f_id_src, "feat_no").row.feat_no;
            if let Some(fx) = foe_index {
                other_feats = self.get_other_feats(s, i, fx, f_id_src);
            }
            self.feats_delete(s, i, f_no_dist);
            for (no, _) in &other_feats {
                self.feats_delete(s, i, *no);
            }
            self.charas[s][i].feats_enable.retain(|f| f.0 != f_no_dist);
            self.feats_set(s, i, f_no_src, f_id_src);
            for (no, id) in &other_feats {
                self.feats_set(s, i, *no, *id);
            }
            self.delete_feat_hook(s, i, f_no_dist);
            self.regist_feat_hook(s, i, f_no_src);
            self.change_feat_event(s, i, index, f_id_src, f_no_src);
        }
        if actor {
            self.set_special_state(s, i, SPECIAL_STATE_OVERRIDE_SKILL, 1, 3);
        }
        let entry = OverrideFeat { feat_id: f_id_src, feat_no: f_no_src, owner_index: actor_index, foe_index, other_feats };
        let ov = self.charas[s][i].override_feats.get_or_insert_with(Vec::new);
        match ov.iter_mut().find(|e| e.0 == index) {
            Some(e) => e.1 = entry,
            None => ov.push((index, entry)),
        }
    }

    /// `reset_override_my_feats`.
    pub(crate) fn reset_override_my_feats(&mut self, s: usize, i: usize) {
        let ov = self.charas[s][i].override_feats.clone().unwrap_or_default();
        for (index, o) in &ov {
            let Some(&(f_no_src, f_id_src)) = self.charas[s][i].row.feats.get(*index) else { continue };
            self.feats_delete(s, i, o.feat_no);
            for (no, _) in &o.other_feats {
                self.feats_delete(s, i, *no);
            }
            self.charas[s][i].feats_enable.retain(|f| f.0 != o.feat_no);
            self.feats_set(s, i, f_no_src, f_id_src);
            self.delete_feat_hook(s, i, o.feat_no);
            self.regist_feat_hook(s, i, f_no_src);
            self.change_feat_event(s, i, *index, f_id_src, f_no_src);
            self.set_special_state(s, i, SPECIAL_STATE_OVERRIDE_SKILL, 1, 0);
        }
        self.charas[s][i].override_feats = Some(Vec::new());
    }

    /// `change_feat_event(@cc.index, index, feat_id, feat_no)`.
    fn change_feat_event(&mut self, s: usize, i: usize, index: usize, feat_id: i64, feat_no: i64) {
        let idx = self.charas[s][i].index as i64;
        self.ev(Obj::Chara(s as u8, i as u8), "change_feat_event", vec![V::I(idx), V::I(index as i64), V::I(feat_id), if feat_no == crate::rule::feat::FEAT_NO_NIL { V::Nil } else { V::I(feat_no) }]);
    }
}
