//! The avatar's `AvatarEvent` context chain (`rule/context.rb`, `BaseEvent.regist_event`).
//!
//! Every avatar event runs through `event_start`: it joins the chain that is
//! `:active` (or `:return`), or opens a new one, runs its function, calls its
//! finish handlers only while it is the last entry of the chain, then
//! `event_finish` pops it (the chain turns `:return` while entries remain, and
//! is dropped when none do). A handler that raises skips `event_finish`: that
//! event stays in the chain for the rest of the avatar object's life. Later,
//! an event that is in the chain but not last runs without calling its
//! handlers, and one that is last of a `:return` chain calls them with a nil
//! `ret` (its function did not run).

use crate::db::achievement::AchEvent;
use crate::db::live_avatar_quest::QuestEvent;

/// The controller whose handlers are registered on the avatar object.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum EvServer {
    /// No `regist_avatar_event` (no `@event`, or nothing listened).
    #[default]
    None,
    Lobby,
    Quest,
    RaidData,
    Raid,
    Game,
    /// Game after `duel_finish_handler` added the `slot_card_get_event` listener.
    GameReward,
    Match,
    /// DataServer's `regist_avatar_event`: the four achievement events.
    Data,
}

const ACH: [&str; 4] = ["achievement_clear_event", "add_new_achievement_event", "delete_achievement_event", "update_achievement_info_event"];

const LOBBY: [&str; 33] = [
    "use_energy_event",
    "use_free_duel_count_event",
    "update_remain_time_event",
    "update_energy_max_event",
    "update_friend_max_event",
    "update_part_max_event",
    "get_exp_event",
    "level_up_event",
    "get_deck_exp_event",
    "deck_level_up_event",
    "update_gems_event",
    "item_get_event",
    "item_use_event",
    "part_get_event",
    "coin_use_event",
    "slot_card_get_event",
    "chara_card_get_event",
    "update_result_event",
    "deck_get_event",
    "update_recovery_interval_event",
    "update_quest_inventory_max_event",
    "update_exp_pow_event",
    "update_gem_pow_event",
    "update_quest_find_pow_event",
    "vanish_part_event",
    "achievement_clear_event",
    "add_new_achievement_event",
    "delete_achievement_event",
    "start_sale_event",
    "update_achievement_info_event",
    "drop_achievement_event",
    "change_favorite_chara_id_event",
    "update_combine_weapon_data_event",
];

const QUEST: [&str; 26] = [
    "use_energy_event",
    "update_energy_max_event",
    "quest_get_event",
    "get_exp_event",
    "level_up_event",
    "update_gems_event",
    "item_get_event",
    "item_use_event",
    "quest_state_update_event",
    "quest_progress_update_event",
    "quest_deleted_event",
    "quest_deck_state_update_event",
    "quest_flag_update_event",
    "floor_count_update_event",
    "quest_clear_num_update_event",
    "event_quest_clear_num_update_event",
    "event_quest_flag_update_event",
    "quest_find_at_update_event",
    "get_quest_treasure_event",
    "slot_card_get_event",
    "chara_card_get_event",
    "part_get_event",
    "achievement_clear_event",
    "add_new_achievement_event",
    "delete_achievement_event",
    "update_achievement_info_event",
];

impl EvServer {
    /// Whether this controller registered a finish handler for the event.
    pub fn listens(self, name: &str) -> bool {
        match self {
            EvServer::None => false,
            EvServer::Lobby => LOBBY.contains(&name),
            EvServer::Quest => QUEST.contains(&name) || name == "update_combine_weapon_data_event",
            EvServer::RaidData | EvServer::Raid => {
                ACH.contains(&name)
                    || matches!(name, "send_profound_info_event" | "resend_profound_inventory_event" | "resend_profound_inventory_finish_event" | "item_use_event")
                    || (self == EvServer::Raid && name == "update_combine_weapon_data_event")
            }
            EvServer::Game | EvServer::GameReward => {
                ACH.contains(&name)
                    || matches!(name, "drop_achievement_event" | "item_use_event" | "item_get_event")
                    || (self == EvServer::GameReward && name == "slot_card_get_event")
            }
            EvServer::Match | EvServer::Data => ACH.contains(&name),
        }
    }
}

/// The Ruby event method an `AchEvent` stands for.
pub fn ev_name(e: &AchEvent) -> &'static str {
    use AchEvent::*;
    match e {
        Drop(_) => "drop_achievement_event",
        ItemGet(..) => "item_get_event",
        PartGet(..) => "part_get_event",
        SlotCardGet(..) => "slot_card_get_event",
        CharaCardGet(..) => "chara_card_get_event",
        Gems(_) => "update_gems_event",
        Energy(..) => "use_energy_event",
        RemainTime(..) => "update_remain_time_event",
        FreeDuelCount(_) => "use_free_duel_count_event",
        EnergyMax(_) => "update_energy_max_event",
        Exp(_) => "get_exp_event",
        LevelUp(_) => "level_up_event",
        DeckExp(_) => "get_deck_exp_event",
        DeckLevelUp(_) => "deck_level_up_event",
        Result(_) => "update_result_event",
        StartSale(..) => "start_sale_event",
        FavoriteChara(_) => "change_favorite_chara_id_event",
        CoinUse(_) => "coin_use_event",
        ItemUse(_) => "item_use_event",
        FriendMax(_) => "update_friend_max_event",
        PartMax(_) => "update_part_max_event",
        DeckGet(..) => "deck_get_event",
        VanishPart(..) => "vanish_part_event",
        PartStat(which, _) => match *which {
            "recovery_interval" => "update_recovery_interval_event",
            "quest_inventory_max" => "update_quest_inventory_max_event",
            "exp_pow" => "update_exp_pow_event",
            "gem_pow" => "update_gem_pow_event",
            _ => "update_quest_find_pow_event",
        },
        CombineWeaponData(_) => "update_combine_weapon_data_event",
        Quest(q) => quest_ev_name(q),
        ProfoundInfo(_) => "send_profound_info_event",
        ProfoundInventoryFinish => "resend_profound_inventory_finish_event",
        Clear(_) => "achievement_clear_event",
        AddNew(_) => "add_new_achievement_event",
        Delete(_) => "delete_achievement_event",
        Update(_) => "update_achievement_info_event",
    }
}

pub fn quest_ev_name(q: &QuestEvent) -> &'static str {
    use QuestEvent::*;
    match q {
        Get(..) => "quest_get_event",
        StateUpdate(..) => "quest_state_update_event",
        ProgressUpdate(..) => "quest_progress_update_event",
        DeckStateUpdate(..) => "quest_deck_state_update_event",
        Deleted(_) => "quest_deleted_event",
        FloorCount(_) => "floor_count_update_event",
        FlagUpdate(_) => "quest_flag_update_event",
        ClearNumUpdate(_) => "quest_clear_num_update_event",
        EventFlagUpdate(..) => "event_quest_flag_update_event",
        EventClearNumUpdate(..) => "event_quest_clear_num_update_event",
        Treasure(..) => "get_quest_treasure_event",
        FindAtUpdate(..) => "quest_find_at_update_event",
    }
}

/// The chain of one `AvatarEvent` object.
#[derive(Debug, Clone, Default)]
pub struct EvChain {
    /// The controller whose handlers are registered.
    pub server: EvServer,
    /// `(active, events)`: `[:active | :return, entries...]`. `None`: no chain left.
    chain: Option<(bool, Vec<&'static str>)>,
}

impl EvChain {
    /// Nothing is stuck: every event starts and finishes on its own.
    pub fn idle(&self) -> bool {
        self.chain.is_none()
    }

    fn finish(&mut self) {
        if let Some((act, v)) = &mut self.chain {
            v.pop();
            if v.is_empty() {
                self.chain = None;
            } else {
                *act = false;
            }
        }
    }

    /// Fire `name`. `raises`: its handler raises on the value it would get.
    /// `Ok(true)`: the handler runs with the value (the reply goes out);
    /// `Ok(false)`: it does not run, or runs without sending.
    pub fn fire(&mut self, name: &'static str, raises: bool) -> anyhow::Result<bool> {
        let in_chain = self.chain.as_ref().is_some_and(|(_, v)| v.contains(&name));
        if !in_chain {
            match &mut self.chain {
                Some((act, v)) => {
                    *act = true;
                    v.push(name);
                }
                None => self.chain = Some((true, vec![name])),
            }
            if raises {
                anyhow::bail!("no implicit conversion of nil into Integer");
            }
            self.finish();
            return Ok(true);
        }
        let (act, v) = self.chain.as_ref().unwrap();
        if v.last() != Some(&name) {
            return Ok(false);
        }
        if *act {
            if raises {
                anyhow::bail!("no implicit conversion of nil into Integer");
            }
            self.finish();
            return Ok(true);
        }
        // `:return`: the function did not run; the handlers get a nil `ret`.
        let listened = self.server.listens(name);
        match name {
            // `if ret ... else SERVER_LOG.fatal`
            "quest_get_event" => {}
            // sends with no arguments
            "resend_profound_inventory_finish_event" => {
                self.finish();
                return Ok(listened);
            }
            _ if listened => anyhow::bail!("undefined method `[]' for nil:NilClass"),
            _ => {}
        }
        self.finish();
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stuck_handler_blocks_later_ones() {
        let mut c = EvChain { server: EvServer::Quest, ..Default::default() };
        // login: resend_quest_inventory, nil status
        assert!(c.fire("quest_get_event", true).is_err());
        // quest_all_clear: set_damage_set on a row with a nil status
        assert!(c.fire("quest_deck_state_update_event", true).is_err());
        // get_quest -> resend_quest_inventory: in the chain but not last, no handler, no raise
        assert_eq!(c.fire("quest_get_event", true).unwrap(), false);
        // another event joins and finishes: the chain turns :return
        assert_eq!(c.fire("use_energy_event", false).unwrap(), true);
        // last of a :return chain: the handler gets nil and raises
        assert!(c.fire("quest_deck_state_update_event", false).is_err());
    }

    #[test]
    fn return_chain_quest_get_logs_and_pops() {
        let mut c = EvChain { server: EvServer::Quest, ..Default::default() };
        assert!(c.fire("quest_get_event", true).is_err());
        assert_eq!(c.fire("get_exp_event", false).unwrap(), true);
        assert_eq!(c.fire("quest_get_event", false).unwrap(), false);
        assert!(c.idle());
        assert_eq!(c.fire("quest_get_event", false).unwrap(), true);
    }
}
