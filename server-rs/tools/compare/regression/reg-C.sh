#!/bin/bash
# full regression stream C on Rust with the latest frontend
cd /tmp/accept
./sop-gen.sh 'check_source_library|librarybrowseqa|library-browse-fixture.rb|browse' >> /tmp/accept/reg-C.out 2>&1; echo "## 1/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_library|librarybrowseqa|library-browse-fixture.rb|story' >> /tmp/accept/reg-C.out 2>&1; echo "## 2/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_library|librarybrowseqa|library-browse-fixture.rb|favorite' >> /tmp/accept/reg-C.out 2>&1; echo "## 3/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_library|librarybrowseqa|library-portrait-fixture.rb|result' >> /tmp/accept/reg-C.out 2>&1; echo "## 4/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth|growthqa|lobby-deck-growth-fixture.rb|first' >> /tmp/accept/reg-C.out 2>&1; echo "## 5/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth|growthqa|lobby-deck-growth-fixture.rb chain-batch|chain-batch' >> /tmp/accept/reg-C.out 2>&1; echo "## 6/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb rare-first|rare-first' >> /tmp/accept/reg-C.out 2>&1; echo "## 7/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb rare-first-short|rare-first-short' >> /tmp/accept/reg-C.out 2>&1; echo "## 8/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb rare-chain|rare-chain' >> /tmp/accept/reg-C.out 2>&1; echo "## 9/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb chaos-conversion|chaos-conversion' >> /tmp/accept/reg-C.out 2>&1; echo "## 10/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb episode-first|episode-first' >> /tmp/accept/reg-C.out 2>&1; echo "## 11/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb episode-first-short|episode-first-short' >> /tmp/accept/reg-C.out 2>&1; echo "## 12/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb next-matrix|next-matrix' >> /tmp/accept/reg-C.out 2>&1; echo "## 13/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb monster-coin|monster-coin' >> /tmp/accept/reg-C.out 2>&1; echo "## 14/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb monster-coin-short|monster-coin-short' >> /tmp/accept/reg-C.out 2>&1; echo "## 15/67 done" >> /tmp/accept/reg-C.out
./sop-gen.sh 'check_source_deck_growth_rare|growthqa|lobby-deck-growth-fixture.rb monster-coin-high|monster-coin-high' >> /tmp/accept/reg-C.out 2>&1; echo "## 16/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis|mineral-and-exp||UNLIGHT_WEAPON_SYNTHESIS_PLAYER=weaponqa' >> /tmp/accept/reg-C.out 2>&1; echo "## 17/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-ordinary|purchased-weapon||' >> /tmp/accept/reg-C.out 2>&1; echo "## 18/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-dedicated-levelup|dedicated-exp||' >> /tmp/accept/reg-C.out 2>&1; echo "## 19/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-dedicated-craft|dedicated-craft||UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER=weaponqa' >> /tmp/accept/reg-C.out 2>&1; echo "## 20/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-dedicated-craft-levelup|dedicated-craft-levelup||UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER=weaponqa UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP=145' >> /tmp/accept/reg-C.out 2>&1; echo "## 21/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-dedicated-craft-passive|dedicated-craft-passive||UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER=weaponqa UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP=120' >> /tmp/accept/reg-C.out 2>&1; echo "## 22/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-add-passive|add-passive||' >> /tmp/accept/reg-C.out 2>&1; echo "## 23/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-add-passive|binder-rank-cancel||' >> /tmp/accept/reg-C.out 2>&1; echo "## 24/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-add-passive|binder-rank-reopen||' >> /tmp/accept/reg-C.out 2>&1; echo "## 25/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-material 7000|add-passive|--passive-material 7000 --passive-start-exp 35|' >> /tmp/accept/reg-C.out 2>&1; echo "## 26/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-material 7002|add-passive|--passive-material 7002 --passive-start-exp 35|' >> /tmp/accept/reg-C.out 2>&1; echo "## 27/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-material 7003|add-passive|--passive-material 7003 --passive-start-exp 35|' >> /tmp/accept/reg-C.out 2>&1; echo "## 28/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-material 7004|add-passive|--passive-material 7004 --passive-start-exp 35|' >> /tmp/accept/reg-C.out 2>&1; echo "## 29/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-material 7005|add-passive|--passive-material 7005 --passive-start-exp 35|' >> /tmp/accept/reg-C.out 2>&1; echo "## 30/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-base 10000|add-passive|--passive-base 10000 --passive-material 7005 --passive-start-exp 40|' >> /tmp/accept/reg-C.out 2>&1; echo "## 31/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-base 9000|add-passive|--passive-base 9000 --passive-material 7000 --passive-start-exp 40|' >> /tmp/accept/reg-C.out 2>&1; echo "## 32/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-dedicated 10002|add-passive|--passive-base 10002 --passive-material 7005 --passive-start-exp 115|' >> /tmp/accept/reg-C.out 2>&1; echo "## 33/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_weapon_combine|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-passive-dedicated 10007|add-passive|--passive-base 10007 --passive-material 7004 --passive-start-exp 125|' >> /tmp/accept/reg-C.out 2>&1; echo "## 34/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_combined_weapon_slot|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-equip|ordinary||' >> /tmp/accept/reg-C.out 2>&1; echo "## 35/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_deck_combined_weapon_slot|weaponqa|lobby-halls-mutation-fixture.rb weapon-synthesis-dedicated|dedicated||' >> /tmp/accept/reg-C.out 2>&1; echo "## 36/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_battle|sessqa|quest-next-fixture.rb|next-progress||' >> /tmp/accept/reg-C.out 2>&1; echo "## 37/67 done" >> /tmp/accept/reg-C.out
./sop-gen2.sh 'check_source_battle|weaponbattleqa|quest-next-fixture.rb combined-weapon|weapon-modifiers||' >> /tmp/accept/reg-C.out 2>&1; echo "## 38/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|all' >> /tmp/accept/reg-C.out 2>&1; echo "## 39/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa extended|extended' >> /tmp/accept/reg-C.out 2>&1; echo "## 40/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa short|darkroom-short' >> /tmp/accept/reg-C.out 2>&1; echo "## 41/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa reorder-coin|reorder-coin' >> /tmp/accept/reg-C.out 2>&1; echo "## 42/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-character|equipped-character' >> /tmp/accept/reg-C.out 2>&1; echo "## 43/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-character|deck-remove-equipped' >> /tmp/accept/reg-C.out 2>&1; echo "## 44/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-character|deck-clear-mixed' >> /tmp/accept/reg-C.out 2>&1; echo "## 45/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-character|deck-selector-character-pending' >> /tmp/accept/reg-C.out 2>&1; echo "## 46/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-character|deck-selector-event-pending' >> /tmp/accept/reg-C.out 2>&1; echo "## 47/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa equipped-sole|deck-clear-sole-equipped' >> /tmp/accept/reg-C.out 2>&1; echo "## 48/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|deck-remove-sole' >> /tmp/accept/reg-C.out 2>&1; echo "## 49/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa slot-browse|slot-browse' >> /tmp/accept/reg-C.out 2>&1; echo "## 50/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa slot-edit|slot-edit' >> /tmp/accept/reg-C.out 2>&1; echo "## 51/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|clothes-potion' >> /tmp/accept/reg-C.out 2>&1; echo "## 52/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|clothes-purchase-full-ap' >> /tmp/accept/reg-C.out 2>&1; echo "## 53/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|body-accessory-record-friend' >> /tmp/accept/reg-C.out 2>&1; echo "## 54/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|shop-drawers-darkroom-ap' >> /tmp/accept/reg-C.out 2>&1; echo "## 55/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|shop-quote-drawers' >> /tmp/accept/reg-C.out 2>&1; echo "## 56/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|shop-quantity-drawers' >> /tmp/accept/reg-C.out 2>&1; echo "## 57/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|shop-pending-drawers' >> /tmp/accept/reg-C.out 2>&1; echo "## 58/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa clothes-potion|darkroom-ap-expiry' >> /tmp/accept/reg-C.out 2>&1; echo "## 59/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|shop-deck-controls' >> /tmp/accept/reg-C.out 2>&1; echo "## 60/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|shop-deck-cold-controls' >> /tmp/accept/reg-C.out 2>&1; echo "## 61/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|shop-deck-scroll-controls' >> /tmp/accept/reg-C.out 2>&1; echo "## 62/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|deck-scroll-drag' >> /tmp/accept/reg-C.out 2>&1; echo "## 63/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|deck-side-card-drag' >> /tmp/accept/reg-C.out 2>&1; echo "## 64/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-halls-mutation-fixture.rb hallfixtureqa|deck-catalog-retry' >> /tmp/accept/reg-C.out 2>&1; echo "## 65/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-shop-premium-fixture.rb hallfixtureqa 1|shop-premium' >> /tmp/accept/reg-C.out 2>&1; echo "## 66/67 done" >> /tmp/accept/reg-C.out
./sop-batch2.sh 'lobby-shop-premium-fixture.rb hallfixtureqa 25|shop-premium-types' >> /tmp/accept/reg-C.out 2>&1; echo "## 67/67 done" >> /tmp/accept/reg-C.out
echo REGDONE >> /tmp/accept/reg-C.out
