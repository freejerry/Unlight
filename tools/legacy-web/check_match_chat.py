#!/usr/bin/env python3
"""Chat in the Match room and in a Game duel between two new clients on the original Ruby ChatServer.

Match ChatArea: the channel welcome, ChatTextInput(CHANNEL_LOG) on Enter and on MatchBG's chat button
(cs_message_channel), and ChannelComboBox (cs_channel_in), which keeps Ch:B lines away from Ch:A.
Game ChatArea: cs_channel_out at the duel start, cs_message_duel to the opponent's player id, yellow
lines in the Chat and All tabs but not Game, and ChatTalk flashing for the opponent's line only.
"""
import argparse
import json
import subprocess
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm


def chat_text(page):
    return page.locator("#lobby-match-chat-message").inner_text()


def wait_opacity(node, value, seconds):
    deadline = time.monotonic() + seconds
    while node.evaluate("node => getComputedStyle(node).opacity") != value:
        assert time.monotonic() < deadline, f"ChatTalk never reached opacity {value}"
        node.page.wait_for_timeout(30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    actors = {}
    for role, roster in (("host", [1]), ("guest", [21])):
        actors[role] = {"name": f"mc{role[0]}" + token_hex(4), "password": token_hex(8),
                        "avatar": ("聊天" if role == "host" else "對話") + token_hex(2).translate(cm.DIGITS),
                        "roster": roster}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium,
                                             args=["--autoplay-policy=no-user-gesture-required"])
        pages = {}
        for role, actor in actors.items():
            page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
            pages[role] = page
            cm.register(page, origin, actor["name"], actor["password"])
            try:
                cm.seed(server, actor["name"], actor["avatar"], actor["roster"])
            except subprocess.CalledProcessError as error:
                raise SystemExit(f"Fixture failed: {(error.stderr or error.stdout or '').strip()[-400:]}")
            cm.tap_wire(page, origin)
            cm.login(page, origin, actor["name"], actor["password"])
        for page in pages.values():
            cm.close_news(page)
        cm.open_match(pages, args.out)
        host, guest = pages["host"], pages["guest"]
        hname, gname = actors["host"]["avatar"], actors["guest"]["avatar"]
        for page in pages.values():
            expect(page.locator("#lobby-match-chat-input")).to_be_enabled()
            expect(page.locator("#lobby-match-chat-message")).to_contain_text("A", timeout=cm.TIMEOUT)

        # Enter speaks in the current channel; both players in Ch:A get "name:text".
        host.locator("#lobby-match-chat-input").fill("大家好")
        host.locator("#lobby-match-chat-input").press("Enter")
        for page in pages.values():
            expect(page.locator("#lobby-match-chat-message")).to_contain_text(f"{hname}:大家好", timeout=cm.TIMEOUT)
        expect(host.locator("#lobby-match-chat-input")).to_have_value("")

        # The guest moves to Ch:B: the welcome names B, and A and B no longer hear each other.
        guest.locator("#lobby-match-chat-channel").click()
        expect(guest.locator("#lobby-match-chat-channel-options")).to_be_visible()
        guest.screenshot(path=str(args.out / "01-guest-channel-list.png"))
        guest.locator("#lobby-match-chat-channel-option-1").click()
        expect(guest.locator("#lobby-match-chat-channel")).to_have_text("Ch:B")
        expect(guest.locator("#lobby-match-chat-message")).to_contain_text("B", timeout=cm.TIMEOUT)
        guest.wait_for_timeout(500)
        guest.locator("#lobby-match-chat-input").fill("B頻道")
        guest.locator("#lobby-match-chat-send").click()
        expect(guest.locator("#lobby-match-chat-message")).to_contain_text(f"{gname}:B頻道", timeout=cm.TIMEOUT)
        host.locator("#lobby-match-chat-input").fill("只在A")
        host.locator("#lobby-match-chat-input").press("Enter")
        expect(host.locator("#lobby-match-chat-message")).to_contain_text(f"{hname}:只在A", timeout=cm.TIMEOUT)
        host.wait_for_timeout(1500)
        assert "B頻道" not in chat_text(host), chat_text(host)
        assert "只在A" not in chat_text(guest), chat_text(guest)
        for role, page in pages.items():
            page.screenshot(path=str(args.out / f"02-{role}-channels.png"))
        guest.locator("#lobby-match-chat-channel").click()
        guest.locator("#lobby-match-chat-channel-option-0").click()
        expect(guest.locator("#lobby-match-chat-channel")).to_have_text("Ch:A")
        guest.wait_for_timeout(800)

        # A 1vs1 room: Game ChatArea speaks to the opponent only.
        host.locator("#lobby-match-create-room").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=cm.TIMEOUT)
        host.locator("#lobby-match-room-rule").click()
        host.locator("#lobby-match-room-rule-option-0").click()
        host.locator("#lobby-match-create-submit").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=cm.TIMEOUT)
        room_id = host.locator("#lobby-match").get_attribute("data-host-room-id")
        row = guest.locator(f'[data-room-id="{room_id}"]')
        expect(row).to_be_visible(timeout=cm.TIMEOUT)
        row.click()
        guest.locator("#lobby-match-join-room").click()
        for page in pages.values():
            expect(page.locator("#quest-battle-chat-input")).to_be_visible(timeout=60000)
        cm.wait_move(host)
        # Sample ChatTalk on every frame: the fade-in, 0.5 s hold and fade-out last 1.3 s in all.
        host.evaluate("""() => {
          const node = document.querySelector('#quest-battle-chat-talk img');
          globalThis.__talk = [];
          const sample = () => { globalThis.__talk.push(Number(getComputedStyle(node).opacity)); requestAnimationFrame(sample); };
          requestAnimationFrame(sample);
        }""")
        guest.locator("#quest-battle-chat-input").fill("請多指教")
        guest.locator("#quest-battle-chat-input").press("Enter")
        talk = host.locator("#quest-battle-chat-talk img")
        expect(host.locator('.quest-battle-game-log-line[data-kind="chat"]')).to_have_text(f"{gname}:請多指教",
                                                                                         timeout=cm.TIMEOUT)
        host.screenshot(path=str(args.out / "03-host-duel-chat-all.png"))
        guest_line = guest.locator('.quest-battle-game-log-line[data-kind="chat"]')
        expect(guest_line).to_have_text(f"{gname}:請多指教")
        assert guest.locator("#quest-battle-chat-talk img").evaluate("node => getComputedStyle(node).opacity") == "0"
        assert host.locator('.quest-battle-game-log-line[data-kind="chat"]').evaluate(
            "node => getComputedStyle(node).color") == "rgb(255, 255, 0)"
        wait_opacity(talk, "0", 3)
        talk_samples = host.evaluate("globalThis.__talk")
        assert max(talk_samples) == 1 and talk_samples[0] == 0 and talk_samples[-1] == 0, talk_samples
        # ChatArea: the TextArea background covers the tabs' first column, the labels carry a white glow, and
        # the Flex scroll bar is the 16 px Halo track inside the area.
        layout = host.evaluate("""() => {
          const tab = document.querySelector('.quest-battle-chat-tab'), log = document.querySelector('.quest-battle-chat-log');
          const bar = document.querySelector('.quest-battle-game-log-bar');
          return { log: [log.style.left, log.style.top, log.style.width, log.style.height],
            logAboveTab: Boolean(tab.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING),
            glow: getComputedStyle(document.querySelector('.quest-battle-chat-label')).textShadow.split('rgb').length - 1,
            bar: [bar.className.includes('flex-scrollbar-halo'), bar.style.left, bar.style.width,
              getComputedStyle(bar.querySelector('.flex-scrollbar-up')).left] };
        }""")
        assert layout == {"log": ["168px", "560px", "285px", "68px"], "logAboveTab": True, "glow": 8,
                          "bar": [True, "437px", "16px", "3px"]}, layout
        host.locator("#quest-battle-chat-tab-chat").click()
        expect(host.locator('.quest-battle-game-log-line[data-kind="game"]').first).to_be_hidden()
        expect(host.locator('.quest-battle-game-log-line[data-kind="chat"]')).to_be_visible()
        host.screenshot(path=str(args.out / "04-host-duel-chat-tab.png"))
        host.locator("#quest-battle-chat-tab-game").click()
        expect(host.locator('.quest-battle-game-log-line[data-kind="chat"]')).to_be_hidden()
        host.screenshot(path=str(args.out / "05-host-duel-game-tab.png"))
        host.locator("#quest-battle-chat-tab-all").click()
        host.locator("#quest-battle-chat-input").fill("你好")
        host.locator("#quest-battle-chat-input").press("Enter")
        expect(guest.locator('.quest-battle-game-log-line[data-kind="chat"]').last).to_have_text(f"{hname}:你好",
                                                                                               timeout=cm.TIMEOUT)
        guest.wait_for_timeout(400)
        guest.screenshot(path=str(args.out / "06-guest-duel-chat.png"))
        result = {role: {"channelLog": None, "wire": page.evaluate("globalThis.__wire ?? []")}
                  for role, page in pages.items()}
        browser.close()
    # Chat CS: 6 cs_message_duel, 7 cs_message_channel, 9 cs_channel_in, 10 cs_channel_out.
    for role, value in result.items():
        value["chatCommands"] = [f'{entry["peer"]}:{entry["data"][:4]}' for entry in value["wire"]
                                 if entry["dir"] == "CS" and entry["data"][:4] in ("0006", "0007", "0009", "000a")]
    (args.out / "chat.json").write_text(json.dumps({**actors, "result": result}, ensure_ascii=False, indent=1))
    print(json.dumps({role: value["chatCommands"] for role, value in result.items()}))
    print("Match channel chat and Game duel chat matched the original ChatServer routing.")


if __name__ == "__main__":
    main()
