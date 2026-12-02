#!/usr/bin/env python3
"""Extract regular quest detail art from the pinned mirror.

Use: python3 -B tools/legacy-web/extract_quest_detail_art.py ASSET_ROOT \
    source-login/quest-art --swfdump /path/to/Flex/bin/swfdump

Requires Pillow, Cairo and librsvg. Input SWFs are pinned;
swfdump reads the original tags and timelines without running ActionScript.
Generate the castle candles with extract_quest_stage0_art.py after this command.
"""

import argparse
import ctypes
import json
import re
import subprocess
from base64 import b64decode, b64encode
from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from hashlib import sha256
from io import BytesIO
from math import ceil
from pathlib import Path
from struct import pack, unpack_from
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
from zlib import compress, decompress

from PIL import Image

from source_stage_art import indexed_png, straight_component, tags


REVISION = "0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e"
QUEST_DIR = Path("data/image/quest")
NS = "{http://macromedia/2003/swfx}"
TWIPS = 20
DEFINITION_TAGS = {
    2: "DefineShape", 22: "DefineShape2", 32: "DefineShape3", 83: "DefineShape4",
    34: "DefineButton2", 39: "DefineSprite", 46: "DefineMorphShape", 84: "DefineMorphShape2",
    6: "DefineBits", 20: "DefineBitsLossless", 35: "DefineBitsJPEG3", 36: "DefineBitsLossless2",
}
SOURCE_DIGESTS = {
    "message_bonus": "1cccb2750d9a34db3b2c8eb4b0003cb6bc51bb7665b230ca975ea0f5a92134c7",
    "btn_mapback_ch": "b7fcfdaef7346263f02b5fe5887ec05861a2b24af4fd05669053184059f36804",
    "btn_quest": "3cdd8a9f8cd256058566c581c6813c0d20146172d95a1753960152778ee5b237",
    "map_data": "c8a1784e2202fa4e317482fdd7ece2b93f910fbf220b30aa3dd3a8cb0a2fd81e",
    "map_base": "ad46a98e104990e973acbbda008885f5f6edea70184c9d49514c7b4206b6b0b2",
    "map_pass_left": "7b0ff0c731d731e9281d0cab72ec3582725035b54f4df90307af87b80ffcccd6",
    "map_pass_center": "616902b636e1b3ba84714d0da944ced1326ad9f1150dcb6bce674cd4acba2e32",
    "map_pass_right": "2e2b5d3e2cd95897ba4600317f7739ca994b659de713d6f45e0c56f12bf3f3cf",
    "land_al_arch": "f3bb1f02b2893fdaab92e600634bd70538f47a2c10f32b97de32fff6abe87cbf",
    "land_am_stone": "35a0e8cac598ac45282bf7478abde867b2a78e6cc026bee0c574d0edc4656070",
    "land_am_wasteland": "e9308b1f98ca2fc7891c2576ed9f78d7874dcefddda9ae799b366b8179618683",
    "land_end_throne": "abea4c5b314b9fb89529f7cd1c38925b9fc80a15be51864e5d20058c66111224",
    "land_event": "a027f4784a036a7de5fd649fd489edb2113838e675fe29ff5924ac7e293044e9",
    "land_subevent": "25153e5cf9ee0b0babec7437384d4efde122702a9857a7032fe941dc9285a2d9",
    "land_ml_castle": "8534bb571facbff22927873edc90d9655641ebddd9f899cb49e072b2a4349862",
    "land_sl_gate": "8534bb571facbff22927873edc90d9655641ebddd9f899cb49e072b2a4349862",
    "land_sl_cemetery": "4911aec7b51eecab416ca5fc0f583189db33d56d70b81e330a4a52b562d93a8c",
    "land_sl_forest": "58c8b3e2dc400dee3044364f112c83aee84a4d6e5ea23b8fddec374069fbe5e0",
    "land_sl_lake": "46064debc1f45793462218d136436db4fb28d7e22a8fd535161130ff7b01b44c",
    "land_sl_road": "cd92e79b679c1af7822083b58311d85b054dc1907c5db72b395df4535f22a9fb",
    "land_sl_ruin": "e3d23d732faa68f1960a79ff47b18f5fa4305f861df928593cc5236405381334",
    "land_sl_village": "db90d3151fe0cbfbec795ae93ecb473587c9e5f0602f5c5d1c9c6d55ed8ce4ea",
    "land_sl_wilderness": "caa2df1f24e0afffe26ee6ac19f46fda75d137ca28f2837c3ac01dfe04ff4740",
    "unit_chara01": "b7b6a68cc786ba4ac43ca8c35a9a5cda0935fe0c00fe4382923684658899c41d",
    "unit_chara03": "6cd2e124f7efd8a71e8d332d9da104e6cb191c975222424012e4bb257ea75482",
    "unit_chara04": "b2b425125e5897e0c460f49116d60f7a4354389022a44dfe3c75b27bcdf2cb26",
    "unit_chara11": "f6fdb01b3ff95d95d14f7bc650a102b79f7e0bcf150e01c318bedfaae0e939d2",
    "unit_chara12": "7c67cb97b7e14dfac14d5f54039ce786d91ed4266b04dadcdb1c572485675496",
    # QuestCharaImage's whole set, which RageRankingEffect draws for the Raid boss's damage ranking.
    "unit_mon01": "63cc122fcb9c3a16cc30840694efbd1b8521d67a9610910ca5c637b7c4a194cb",
    "unit_chara02": "92652083473b434d0bf47aa3222e81025407bf94b6d6388506048e2813451970",
    "unit_chara05": "8d783aa8c24c6aaa98af80802a55e58dc5fda47c61a8513edbf91b8a7619625e",
    "unit_chara06": "37ebeb8e6eb4fb15eec776a900e6f7d751d67b06a0c7eaa218fa9153fc50207c",
    "unit_chara07": "071eeef87d04fd99973c1c57a4b8db95085401727ef26faef2f6f9f2dd0023d4",
    "unit_chara08": "6b563c56bae447a678da4eeb055b6e1ccad9a822a835cfa530cbe05774c82c5e",
    "unit_chara09": "8a9b2134a9874e00f911c10d7e6945d5b2ee23ca9dc536b1775e1c0808c44e8e",
    "unit_chara10": "ed4d9c41c507eea95e08450f71c93d4aefdfdb5d1c863dc2417667336c716cdb",
    "unit_chara13": "bb3a1fc38deb46e91719cf70e3fd48dedd8811f7086f2e8ef9554e34ed88acae",
    "unit_chara14": "931b7908a69778837d02f43844822caad8f04d75000acd23ee14bb95ac926690",
    "unit_chara15": "b81f583535d18900ef7967f45ccaf74d6d46bbdba9f88a34c1508d9896f99910",
    "unit_chara16": "41db10b0c2741d6483e0929dc22a00272752ff8ea001d5612363686eac8deea8",
    "unit_chara17": "17f0372571228492d9ce94ab306242ffd0d2a0918f75c4bcca22d76aaeb9cb60",
    "unit_chara18": "43249ec9e94337095ad776eea5bb5a9f921b9c57fe3ed032d76f1b5b3d25a47d",
    "unit_chara19": "a7863e19a1724e4e8625dc58e27018b76b74b7c1e0f8fbc80f812a9b0d54f2d5",
    "unit_chara20": "1e4747c8ee8d0e046ffeb2bde807623ec051b54d832e374f340725619ce822f6",
    "unit_chara21": "cd8eaeb2a6e0a03d0c66f679ab27b78c1f2e0a46d5dfe70345f86c2747411129",
    "unit_chara22": "3339f6fea9330b7b3a59ca2c2670c53c30ec20db7bddc365d08958deca7041d9",
    "unit_chara23": "ca33abd42b2ce107c40c2273dcc19ea36e975324e74da7cd2cae6a67ba4ddca8",
    "unit_chara24": "620282ae92cada21585b23e74e14c7cb032a8be15b4e925605b1b608c0081175",
    "unit_chara25": "aa5a24283ac0a1e3fdee4f78d949eca4b053e8a05508523ea096d8e0f2594766",
    "unit_chara26": "6a7f6977ee019ca7940cd4a2d322d78c22a7252d28e54d212a65593659949d27",
    "unit_chara27": "41d6f7c322d60e867fab710c2c3ebd9da8b7e823faa5d4dae33ed0f4360e320c",
    "unit_chara28": "3feb6178e1fe4d5d33e0f62060d6eba6dbfcfd82f108df05b1bd64c71906587c",
    "unit_chara29": "99fa7d9083f609b97176dd610a6063a91ec41118d9a41bad189309ee70589af6",
    "unit_chara30": "9cd8405c4751726894e56b6dfa09ace7e3fdaecbc7871867f62a72c5270d2dc5",
    "unit_chara31": "08617477216780071a6a86c81d22a05e07670fed3fb704a5786897ec94314060",
    "unit_chara32": "f168cb5c7580f3c2e513161e0ecdfd175c877e226314df59ea44c62577f797e0",
    "unit_chara33": "936f647796b17732fc3a7ebe90787b7f607e605a375a72b5de2de6de78319bb0",
    "unit_chara34": "063afd925834e2fafe92af3b4ec49754baccdbe9674de58d5a02b87d8b6c1c70",
    "unit_chara35": "8a56795624523d4affaaf0964fc8d4c97094eababa02fc74ef98f89b6e2e0161",
    "unit_chara36": "e321f530214e300f300ef5ccd3b7fdecf1a44cfdf83d1559cf5acae486a64663",
    "unit_chara37": "86fd72e04730aa4143d58ac119334acbd5926c065b8b5a6117bca3a94a346162",
    "unit_chara38": "32713eb0f83c2f95b192ac5aa63a0c1114aa961e3671ba5d0fc67c7f699765b9",
    "unit_chara39": "1e0456882a7c399bfe5aae901e63bd6e3b471bacfd0a53b25a7bb43c339f1f5f",
    "unit_chara40": "5b5c127b0e9d5186fac2bbda4b6e297a3888d3941b3ffdd1f894edd17af54903",
    "unit_chara41": "76ea53a289fdecdefae219e5752b61f555fb603a2d69550ee69d8c51dc90f14e",
    "unit_chara42": "f3028798d874296211e7b5a531b219977ba0f181ab36da1746c7993595184c35",
    "unit_chara43": "ee69d458f3c801f5c1c2494f89b9cfca2c5ddec5d0eea8aeb0f60ea6b207ffdc",
    "unit_chara44": "da880d60dfaed3f7a20c6d372f0bfb20c72473cf8fce50cf0ffa75e2c5994a1e",
    "unit_chara45": "b369f0c9c5b91addd64edb21b862e064f5d4ea93096c09c956a9be197f932bb1",
    "unit_chara46": "8a5ceb82d666f7a37f88ae2a82603e526251ef897128d3eb5aa7d8e3aa41a9fa",
    "unit_chara47": "9a1ebeebe40692a30c484c0f872e7311a46a2bf6fd9d09010a0f46bc1576b5c9",
    "unit_chara48": "fafbc070cd67ec7b37ebec70c0a8dfcaaa693be7864289f7dbb467a34ad863d9",
    "unit_chara49": "86f6fe3e0284b3c637a5742963843b4b57b128c525d7a95abdb8096bc4f10403",
    "unit_chara50": "266e48b04622286ad064d729288a3a3b58b4b17794c3510f37fb13355c27bcb1",
    "unit_chara51": "a766b7568dd089cda7430f25d2948dc29f2a01b862a421f98494d6eac9cf9e58",
    "unit_chara52": "c75be2678e5e1a3bbf4bc51402cc213da92db0ed35398cd3e59f28b8e9d9b1c8",
    "unit_chara53": "2f9696821871814bf86b8fe7a116aae8b4ff11d83d2df5f4723bff2d96cbe47f",
    "unit_chara54": "a533c72ff8a73d6b6792cc53f71ba6074300097d9f31848b5931696c4911092a",
    "unit_chara55": "645b1e8ee68e31ec7a9d567b6fd4e16f1e818bd8cef823cba0e38060e84d0831",
    "unit_chara56": "89053dc1530e3919d81485d427d445932c42729adac7c8fce73d0a90d309b8f0",
    "unit_chara57": "b0a1b9e30f6551ed3569f23e0f0a30a8329a6015c690046e244b4160c3842978",
    "unit_chara58": "3262101ae43ff1fcdfc9f6daa6d6bfee67d56809eb825035942447171ac1c488",
    "unit_chara59": "7767670d4e5f59a0ccdba1357347a7c9ad2fb685d46c2fc9b5875aeff0a06f60",
    "unit_chara60": "2c977d3eed9e15e92c049cc9e3006ac10aa7a50eb03f459303f07b0d45d9a365",
    "unit_chara61": "c43087bde9344cc7e0d0f5ee1f7d91db343fc74a013942491e514fbebb6bf2a7",
    "unit_chara62": "c09727b4acd255b3b80894c2f44626f95eab2efc989b09e296331b585bb1b230",
    "unit_chara63": "004d6e49176a8bd7210b61f5508158aebbecbfe20c2a37fa4f52e083997d5ef8",
    "unit_chara64": "03d12df3f108ddb7659d65246a1dc8e79b5e31e6b2a3a5d106ca37992ef00a77",
    "unit_chara65": "e7aaac20775827e9f7903df9ef6d8500196edb1f76e3d01278cee553a868ba67",
    "unit_chara66": "8431f294f4815b4487067ab8d8af28bac8105bfae992bedd48587237dbe91542",
    "unit_chara67": "af7a960f48101a0c16538532ee6a1565b16f7c009cd2cefa419968622c7f83d3",
    "unit_chara68": "4c4b707905bb6ee6215c906adc056630500fa75c6d87a04262008871a5eead65",
    "unit_chara69": "cf1ff0c884fa9e455693ca763e348d7bda1088cc4412b8b43dbd627559c18a0a",
    "unit_chara70": "6d3a494ede83e42fbbb005b42a0aed9d819b148709ce637d1766a4b3ddc75b76",
    "unit_chara71": "f2540f81923351c30ac510eacf58179a00f4c9801d90ed30ed002545af6f8948",
    "unit_chara72": "dc6870fdc7dec02b984d81f80d1edb4b2c32d52444bf9d60629a8a494fea14d4",
    "unit_chara73": "d05bc603ceba2cb21af6dd13551703a709f9996eec4a8a9c2cf7cc8c7ee61c96",
    "unit_chara74": "f61e07777282caa4a22f5c30cbfd1f4e8f246269063d77beb46737b1cbdff0c2",
    "unit_chara75": "d819d12b9f542810949f58de4f3477209e6d2e131710a0d453b65614e1c12f8f",
    "unit_chara76": "38db96fd5ed6840ff489ade02d6f847fa7706a9c3e41044e94702d2002ea73d5",
    "unit_chara77": "da935297109d1ee507acd1f5c2f270e6d5b9e60cfccffed81a6a82eaa53c18b2",
    "unit_chara01n": "b7b6a68cc786ba4ac43ca8c35a9a5cda0935fe0c00fe4382923684658899c41d",
    "unit_chara02n": "92652083473b434d0bf47aa3222e81025407bf94b6d6388506048e2813451970",
    "unit_chara03n": "6cd2e124f7efd8a71e8d332d9da104e6cb191c975222424012e4bb257ea75482",
    "unit_chara04n": "b2b425125e5897e0c460f49116d60f7a4354389022a44dfe3c75b27bcdf2cb26",
    "unit_chara05n": "8d783aa8c24c6aaa98af80802a55e58dc5fda47c61a8513edbf91b8a7619625e",
    "unit_chara06n": "37ebeb8e6eb4fb15eec776a900e6f7d751d67b06a0c7eaa218fa9153fc50207c",
    "unit_chara07n": "071eeef87d04fd99973c1c57a4b8db95085401727ef26faef2f6f9f2dd0023d4",
    "unit_chara08n": "6b563c56bae447a678da4eeb055b6e1ccad9a822a835cfa530cbe05774c82c5e",
    "unit_chara11n": "f6fdb01b3ff95d95d14f7bc650a102b79f7e0bcf150e01c318bedfaae0e939d2",
    "unit_chara12n": "7c67cb97b7e14dfac14d5f54039ce786d91ed4266b04dadcdb1c572485675496",
    "unit_chara13n": "bb3a1fc38deb46e91719cf70e3fd48dedd8811f7086f2e8ef9554e34ed88acae",
    "unit_chara14n": "931b7908a69778837d02f43844822caad8f04d75000acd23ee14bb95ac926690",
    "unit_chara15n": "b81f583535d18900ef7967f45ccaf74d6d46bbdba9f88a34c1508d9896f99910",
    "unit_chara16n": "41db10b0c2741d6483e0929dc22a00272752ff8ea001d5612363686eac8deea8",
    "unit_chara17n": "17f0372571228492d9ce94ab306242ffd0d2a0918f75c4bcca22d76aaeb9cb60",
    "unit_chara18n": "43249ec9e94337095ad776eea5bb5a9f921b9c57fe3ed032d76f1b5b3d25a47d",
    "unit_chara19n": "a7863e19a1724e4e8625dc58e27018b76b74b7c1e0f8fbc80f812a9b0d54f2d5",
    "unit_chara22n": "3339f6fea9330b7b3a59ca2c2670c53c30ec20db7bddc365d08958deca7041d9",
    "unit_chara24n": "620282ae92cada21585b23e74e14c7cb032a8be15b4e925605b1b608c0081175",
    "unit_chara26n": "6a7f6977ee019ca7940cd4a2d322d78c22a7252d28e54d212a65593659949d27",
    "unit_chara27n": "41d6f7c322d60e867fab710c2c3ebd9da8b7e823faa5d4dae33ed0f4360e320c",
    "unit_chara28n": "3feb6178e1fe4d5d33e0f62060d6eba6dbfcfd82f108df05b1bd64c71906587c",
    "bg_btl00a": "d31ddf773955018d227b9bec7a9b3d40d566e111bde7eef10050792eed1b91b3",
    "bg_btl00a_far": "fc69665706cffedd9ca894d99dfde48a6db2cc0e6de40d4a2a123d54afb32170",
    "bg_btl01a": "98436e85b7ecc4dbf55dad84d98f87c917dae46feba78b2bc3bb7904b059ec8b",
    "bg_btl01a_book": "1e89b6afa03cb63cdd3556f39a0f03a5e38edce421b29930ba4fc77b85fe807c",
    "bg_btl00a_book": "34615ce7fe027f31b3ff7f858bcb677d457cc698a47fdf857c48dcc2728187ba",
    "bg_btl02a": "6efa988629c9288fecac1b529d6dba7c58c98a5062e9000bf0e9c6c9597fc927",
    "bg_btl03a": "2a46c9649848ac593073f801fd90bb5a8e3414b77c4e88bd38b90feb8fe25f12",
    "bg_btl03b_mist": "eb3e98e9e454333897c05dc5ed7f76c6ffcb7bdc38969b6b414f83d123915562",
    "bg_btl04a": "4a67eda6066500ec2fd413af4330f74dc82dc18218409d17dbc2866c36127e7c",
    "bg_btl05a": "e9f589d461c03b1ea553e6b528886bc3898f82f3a54ab644a34e7229c9bb7d03",
    "bg_btl06a": "b6f5ca99c18a8adfc0102df24329b966b5a5d926fd17bd77e253de8169af11b2",
    "bg_btl07a": "ab487378eee6fb1ccaa8b4bd45f60de265d63e4e23a2fc45e5907a4e112b1736",
    "bg_btl08a": "9455ab6fb75f30ff33598bfa85739d2fbbe7a08c638cec29f2a278460e4992a0",
    "bg_btl09a_far": "31b0127c9700d175cca8366a49b90174224971fe0eaa58e5818bbb91e22123b7",
    "bg_btl09a_cloud": "013fed417d5ea2fb61c3f68a41780ba969bc0e1bc3093ceae4d5f775e766f189",
    "bg_btl09a": "4ae46a25ff5cb5ca454abd649ba2a84a3e456cae358701045cdf17eaa25a0e22",
    "bg_btl09a_book": "22e6841e36f4adbcee873d50798e67997e6b409521072e8e160e857999121997",
    "bg_btl11a": "94ed3904e83f1c63821174378456ee10f8ddea1566c2de1219658159d84d910f",
    "bg_btl11a_book": "1e278239f01ed3a2f8fbb4ca695552396ccb2a8ecd769031f62c2b890740c8a5",
    "bg_btl12a": "9f5f76fab4ebccdcbd49f51a31bb8ac369d064fff98f6aaab5cbd238de9aa256",
    "bg_btl99a": "a78bded2dd2c5a2a84aef6506961c039fc1489df6291e13afb7c9934a4d2a531",
    "bg_btl99b": "865268adb3a6df5528e2a62374cc16a9024d072f76a2531c6b621080be637158",
    "base": "6289d7c6fe19a62c45692474c692aee1807b59773bb414b9d4b311d87ac9ab5e",
    "phase": "036bf094cb3399748e4da1a6d97ff25f44ccccdf0c6ecd7a58ee4ce856bcceda",
    "space": "8a8dcd9442e9eba116d7b2ca9a573e889975bd391107ce7e317e00063e452bf4",
    "panel_change": "511414f09f03d2950aebb8aadfbee35f22f5e4592741cf85a05ccb976d51b010",
    "think": "b324b23c2abe7567054fce28c1838b2d3c50b77700bdc5008b9d4f1e7594521b",
    "chara_status": "49737c6572cec62dc16ae5e0ad3115fe0ce870c27d259421e1d50a11ff440225",
    "num_btl_p": "abc058c11d47d6c5c4909bf2839780490c1f3482cc180db6db0f9ad5ba4a2f35",
    "range_ch": "6be85aa381b5f4f81a021a305debf917886ca01c716f145dbfe694c7332a5b26",
    "time_base": "a16ffb0cb4bc501b5d7f78ecbb87bc59bf4ab183e62e74550dec3ba5d050cbd4",
    "life_base": "217aa172fbd85e2fb7d64345f6281092936572ca8a7d6bdd3301a9ebe4734fda",
    "card_base": "59c6cd2e1637dc302e2ae423092d3c92314b17b32bb7c276568fb910a81ca29e",
    "cardempty": "943d74df0c7faf73380ede1e5df57aad429af53cc33b0ea9ce158878abba9607",
    "ok": "1f922ef2962b911de12634d77093e354e0b91b7c5366e5f0fa44c491aeb2dbe9",
    "move_f_ch": "98f7db32be64da08584cf3c2ff9d0a8e45a667cae94b08ed8be84643da92ad1b",
    "move_b_ch": "dba99568071ad722a4f7996186041a21da1c8d92789d48983db3083ae3187165",
    "move_s_ch": "a55557039b4eeb0479d0ae1cc58454a142e7ec399b779eafe34fbf8c08f4828e",
    "move_c_ch": "54a06dda09947e654f121b85dfca50fee32acc66721741dd050f919bc2dc85a0",
    "op_hukidashi": "c0b01b089a7063a6f16745856cfefff8cdb5db5ee884e73fa89753155f882dd8",
    "op_up": "8f4bf50b306088735ace0106c0dff5b9c21d9ead42d90f77e70e8a54e38774dd",
    "op_down": "bd53b99f51594d8198d31ab5239b19801367161540603242dce6365bfc7d5dd1",
    "op_name": "124e52af274046f3830d6499f72db87390ade8fe3a7c91d7de761f9206c15694",
    "chat_base": "44b00703d2ae7ffb6d9c10eb655d3dbf95070509cbb35e0509dfb3be25cb947b",
    "talk": "e1e3ee6df3653842e22d9ecc655daf2e08c95c328fc8f3c66a6bc58c09cea5d1",
    "skill_base": "00a20be5b6ef005c8d2b734296f769f2c002acda3e942ad6e788cc38c66c9d6a",
    "avatar_ch": "bd27e6476cd9ba96467a367880c8701db8743a29a6594d5e20d36157f2b69d58",
    "arrow_move": "3625dd0e19b5fc282d3b0943cfff306a580615acc594f68100430494e1109e4d",
    "standchara01_f": "da50c2905bf55ff8603de47f0305959d37c32104a57682d337836696adf97424",
    "standchara03_f": "0acbabbd8ce9f3483893cdad1c0961dcab3dd54cd548c5bcc47ec84cc98be881",
    "standchara04_f": "ff548ffac53b20005c5fd69372e5d32c1c4c74fb0bbdf8916480ca0476df98df",
    "standchara09_f": "b8782c9a2b14117422e2b5f59cad455321a6071276c4036b05122eb525a7af65",
    "standchara11_f": "fe03d041aa5442d51c61c8a40a81a0debdd92a49ce9c3001957a9c1ca3476e7a",
    "standchara12_f": "22ed984b92efc0a0cba84e6b667300d7b4e5f5083f31fc433f1e8b2cfcf9b36f",
    "standchara64_f": "aa884bd47534f2cdb840aed35239d2eb776619afead1ffc324acb3857db1e8b7",
    "standmon001_00_f": "6358207e01180f6b35ba118dbd611ae4813ae7ac8af7162c7d71bae543ab9152",
    "standmon002_00_f": "c43e7eeb9d71a86279fe796f9a2e1884ab564998c8440908a1c13065e363813f",
    "standmon003_00_f": "63d67d31585cddce6f3582956bf722ad00bd3353afc3d27356d77af09ad31e5a",
    "standmon003_01_f": "9c1a3914b9d660e98a7e34534637bea8e312a00db98289e76ebef37d061c72d7",
    "standmon028_00_f": "8cfbf8b27f1d026c91c544cd0b98137ead7cbf41d941b5d2f59be6d539582ea2",
    "standmon038_00_f": "d9f66641962240a957e4b37eea37fb8b6cef0b395b62c5b2ab7b3508db2c7154",
    "standmon043_00_f": "56c8e1db0f5aba9bea614a1272761e256776d1fb81cfc6f9eb303f2b41c423af",
    "standmon043_02_f": "bdbde398a499dccef051833c7b1e8008643d339d3ee68c62bbb1d041e7aa5214",
    "standmon044_00_f": "0b1950f6a492e39028304a1f9b9384f87f0bf2dc24bd1dd8b0827a69234f9a72",
    "standmon099_00_f": "8bf06f272fb599b9525bf752fbc9caab1d9b3d71258ecc8fa862de9e9fc74bd8",
    "standmon100_00_f": "6e8b36ddbd1281a1ebde8fb103c4e42d4c3bba280a00a0544d78f720c0bda4e1",
    "standmon050_00_f": "b96237eee3a6241dd31ed22b6110fec76793a03310ff82dc23495325cff18292",
    "standchara10_f": "455ec578878e539508cad752907fbfc9702abf930c4d0356c766640cd6cd2659",
    "standmon012_02_f": "de21836f609c798ec5990d44fc97277a9ba4292842d150cca9304ea083afa264",
    "standmon011_00_f": "b84a9dde353d2ecb9de6c5a78b9303d202510f2e247b3b28598e16cd33a03971",
    "standmon017_01_f": "dc179911a7c8218c1b5aa16d9646c29b3d7f647756b92783c2e3e7b162df687f",
    "standmon3001_00_f": "f4ff56a4ea17b14d443135038872d26b6a39573974bafbffaa6deebd0f778c56",
    "standchara01n_f": "cbd0ec33d50adf1404c0184cafe771ab083fc60af0391583150e08e5e720dea8",
    "standchara71_f": "9267a79d83aa22352844fbbf768e782507966cfd6b8a02d49ede75ce4fef72df",
    # Raid boss move faces, keyed below by the first CharaCard that uses each stand.
    "standmon051_00_f": "71abc9babadf11102f5b5e27206e435ccde433b025bbab01d8fb4a456c9338ff",
    "standmon052_00_f": "afde9fe2909babdf7467b53f1872c029af7ca1fb5704ebe01acef4cc374aa45c",
    "standmon1001_00_f": "67850d4d3d6fbee801c0e37195decad40cd98a17ca26a110e32879a155f9ad50",
    "standmon1001_01_f": "df2b467265d55eda49b0aaf9fef3d0ba3f23178b5b0d4543e17c8c8960d783b0",
    "standmon1002_00_f": "e31977be8b8324f73bf3d5cb17900a453069f91b78abaf17c49d8463a118b032",
    "standmon1003_00_f": "4a50bffcf965896653a24b2028f3321ebefd762c84cd1fde50001ed42b3f276f",
    "standmon1003_01_f": "5dce49203a1e0e90e3a6bea86aba0dae7e1049602c5299b130235cf9224e0256",
    "standmon1003_02_f": "f61ee98a2c922eeda42844d2ba46a83dc84ad8256edf6bc02f8464ce2e182d26",
    "standmon1004_00_f": "0ef24248b46ae3a946a30817738712020219632d4956755e2aefdd211d514bf3",
    "standmon1005_00_f": "08f253c3e4464b0ed2f2f1c8b317bcbb4d11365894e7110b8fc5beb7159da2a2",
    "standmon1006_00_f": "cf64e95eb6f852f083b2626461dd474f52ed562e2b023fd08f24e104104cc56e",
    "standmon1006_01_f": "4b2a69bb82f7bd3b6ceb25504408e46f0a1ec12ee932dba125c5bf130bb583f1",
    "standmon1006_02_f": "db16a71a86b5926f7fd663949bfadf339b30c3d59c8f3818215e40459e9fe653",
    "standmon1007_00_f": "12986394163f2fb8dc500763e0d90f888627c859dbcc15070cfec4ad16434645",
    "standmon1007_01_f": "c2ad7a90129fe0eb724fe6602d18566ccd092a72c388418f46b133fd1766b236",
    "standmon1007_02_f": "52537d07b2fbc1e32409de3efe49d15505b25bd9d492636ee6e94aaf7d4200d8",
    "standmon1008_00_f": "149ad11c1f816010bfd9ba87f30a33979702f9c94782ad4db729287426aba28a",
    "standmon1008_01_f": "3d89fd8fc481dcd28c9f78a98755e3b84357d8ad449a3a0d1464c5f1cbe45013",
    "standmon1008_02_f": "b3108e7ef22d6497e9b8bdcc736533daf3d14cafdca2ea482556e73f6a9ab997",
    "standmon1009_00_f": "43b113a5d4730d6e39132ad82a9654a83bcde762bd557e6b7b000678ac72cdda",
    "standmon1009_01_f": "9f969314597e87350ce889e405e8ead0906d8a0cdb7a14eb4dd89e088d64c6b4",
    "standmon1009_02_f": "9c572b3a1a15ea2060615ac6e5ffc0748018e8d4f06f1376d53ae9d8b1748526",
    "standmon1010_00_f": "a8127a1fe0d2c37bac611c8918bd05ed25e045d88c3ae05aea8203027ccfc43d",
    "standmon1010_01_f": "a58f93741a7b2d09fae8f43f425d9a2ce69eedb8a10c639eb4dc2ed5b1e5c340",
    "standmon1010_02_f": "23ce1d97af9725a324542b07f0c2dd2ab88bfa502bb68f086800f07109e0443f",
    "standmon1011_00_f": "7b95d663ba0ee76ec993e7711ce0f507d23df634fcc4fc13e6c047fcd7578792",
    "standmon1011_01_f": "ef7806fc4e0c2d96abacf8d6aca43c30c37e05bda7799176975d8b16846ba3dd",
    "standmon1011_02_f": "3f8331540beb68d86a6d3cc3f4457793e61c479f6e497ec76aba0c201c7c07a0",
    "standmon1012_00_f": "babb9a8f602c4aa53da16e0c1263bf45d6ad74672300e0f31db9d06813c6f186",
    "standmon1012_01_f": "8fd823e38c9d0650cf436e04dbedb855cca8340afdbae6a6bb4ca5fc7db073b2",
    "standmon1012_02_f": "90d3783641bc0e76f78fb8ce27ddadbcca8b5aa7dba2f43f90459053b3084e4b",
    "standmon1013_00_f": "866f5d4c72da642c5adcc0af343fdde890a6e9acfb00f5703d569de6f5f9724e",
    "standmon1013_01_f": "eb3e4eb3de6f4682aeb77c4d8e7cf443476424401ba7a7ca9ad523a46333d2f5",
    "standmon1013_02_f": "2dcb47248550acaa363d64f550922b102c9ec756644b0f851288c7ede171ca93",
    "standchara41_f": "8f6e90992da8d97d441c2145714c6d9de4c6643c0dd2a0ed40f8fa9c48ef6379",
    "standchara46_f": "1fd26fb7275918722cc3b0c44dae35fd69895f0cfc4d66e84ec585fe8b54ac8a",
    "standchara48_f": "52503f10e5dc9ae1849826216b1ad610b654bcd88a1275c71bb5d98546946947",
    "standmon040_00_f": "48538d1bdeca222ad99a03d6e78fbe1c343a1cf51782bd12647934a109a1815a",
    "standchara02_f": "103e2c4246b055dec5745c7eb616585e67d79ee4284389678c2e4ecb3b8b9e2a",
    "standchara05_f": "ffd3a917af0efc0e55ae699eac96f013b649206548f0c2c5688005c825327292",
    "standchara06_f": "83ffed944080c8da5251678e893eec09915796f819079bd2de49f2a8c251e4a3",
    "standchara07_f": "6eb932b60f53b59666c19ea1fb735d34a7e5214876884b8a66ec8029477c6040",
    "standchara08_f": "1bd5f50051418a156bdf0824622da636b4df4659d09d67c09e3d47fb605f8cce",
    "standchara13_f": "aef77fc73c0188889660874f7743c80b1d3caa81a80bb596de26d60ec35f91d0",
    "standchara14_f": "e59ddab290c62eed5db94876ddf1c95b44e112225ec0bcddb939dd7d7afc0fa6",
    "standchara15_f": "e9d416b1a6369fefe9abcc52e32ff8eec665e47588830a4d50601d323ec91225",
    "standchara16_f": "6d977cef00392ac313a5afc8446d503b771246d02f3d3f772c7920f5b20332f5",
    "standchara17_f": "f7f9dae95e2e13fcebbb510a4b6170564fb1328d8ac9a72f9b408511cf2f0581",
    "standchara18_f": "e3d25f251254d1ea4e3c51815f3408721dbd4ce61270cbacbfdb98f8d75e0d0f",
    "standchara19_f": "e5a8d73cf8cbb4be5c6f8f0f6c37710da543f9ae67a478c98a99c08ce093121a",
    "standchara20_f": "f54c19fdaff2f120853dc3a79a37a7dc7a7e296c306b1d827424ffcb56674751",
    "standchara21_f": "04b89a86d0be3f1198ca132234c9462756fcdb62835f5e24c0cb85ff0e1b487d",
    "standchara22_f": "3ec46e9e147f4d2aa2623d534481700c20fb4684cc7981e9293ce5b5314edf5b",
    "standchara23_f": "e9067274c7476a73aee1c8a51ec5f3b2b8904ba07fda2f5e9748a201a5f0089c",
    "standchara24_f": "43f00e3231bcc8cea8b7683afad4d04bdd11561a84f1832a25f6b73017167c1d",
    "standchara25_f": "6e5fe35fe2708583f80516d1033004f5d449bfa61b690bf3b13c8dfe988af6d5",
    "standchara26_f": "092760acd0d75cf84bf595d116a252b8dd4c5bd6286fe8480e835842e7b66931",
    "standchara27_f": "0b965948195d83cb8d07d1ce0f55fbed0f76b5b3c6eba0a417373dbd935e9bd5",
    "standchara28_f": "143be241d33b1d42fa409a93b2d38ff09b50413e115fe2b48b98b1fec3a9b8ff",
    "standchara29_f": "516a1e23f02a38caa438698299f97474197ce2b658639e61c3b5787b71007b4c",
    "kvgaleibb_f": "5c08fbde6c0673dd45e4aa49ff34480f71781e188640deb545b3c58ec20076d2",
    "standchara31_f": "b40c5e2f9c059398574b58de98fa8a93f6fcdc8dec57293c142d063635f73322",
    "standchara32_f": "d454b7c65d02ef0b2b4468942a0538441ffcf0ff63d30afccd9280166b2fedc0",
    "standchara33_f": "e58e99730eb7777170b37be4654fbd0cbb42b75f2ec7f5c490bcaee25257f306",
    "standchara34_f": "1f74b46fa6582e5c385c22fd734ad96e6b7e1a9a76d9d5c9ced2b73e6c77903c",
    "standchara35_f": "dbd5bde8db5f7b384cb225daeb00fb9baac0acf51aba1f8923a856c7415b46b4",
    "standchara36_f": "bcfbdcb31357ce9f6c82fad1b652e76987ceb1348bde9a4c1e5e18ca5caa6137",
    "standchara37_f": "74988378ecddc6062d140a28b6098be57e85c244e462ffdf0c2b0cc56dd98832",
    "standchara38_f": "7f37d0d733a19932177a66e91585109dd6b583c1e222567eb6a0b812927971e5",
    "standchara39_f": "72b089b9eccca9a679d5dce9e5ff23ae25ad58dbaaac01942160441df4751715",
    "standchara40_f": "003fe15e00c38859b2577b95a86b7280b8397f2ec51cff75ff2c85f7cf5ddc05",
    "standchara42_f": "5a22f1db543bfbee752d9434c08e4c8dac38571bf42275e12885766e3b3f2dee",
    "standchara43_f": "50f0b77f4ab194799deed2dac05ab1e22f5fc7e8f5bb1853d49a7d3c68fbf387",
    "standchara44_f": "28c8ee272234b74176ca2d15cf4643ee65ebb7645ef7d3ca4bb4d152f16640ba",
    "standchara45_f": "4b40cc075c471af25da5b64d059cfde4890ba0318d0233f82754f33ed36c39e8",
    "standchara47_f": "6d4e472bfac27de1195e7a0a82523c68078bcee77590c226ff6c89a48276b6f9",
    "standchara49_f": "16a3d31d9f864b09e015e53d86b5121c17f7dcd07897f9c699d6d95f1c19b4f4",
    "standchara50_f": "593c89101495733058c5631174b8e91fdf9c9b0f3eaf6149b6daa0eac96ef9b7",
    "standchara51_f": "fab6d025c0a0c648b6ecc6b81c2f89dd4aae03cefd9659b016819cc639d4deb1",
    "standchara52_f": "9bd68920baa106220b3698c0c0bb4c60205aae3050aafdc65b8b05a3b02871a5",
    "standchara53_f": "3a654964a16b977c6b38657407cc445f10f1f4f69f8ea3db5d02ff7e6bc13f70",
    "standchara54_f": "e812fa1daaf488dba614e32e826fc50ad5d194e491bcce20f32d0853cd65815e",
    "standchara55_f": "cabfc76ec991d16a954763aaad023c8c06f85bfb6ec8782812b9ba18f98a01f3",
    "standchara56_f": "1117e4c42e711e08ed6d0945ff596db447a3c8493e2726923d2d35e3fdf0a6ef",
    "standchara57_f": "0381cf624d262097d6899884820df7cf3757d909ae5ba90e24dcf28fed612df1",
    "standchara58_f": "a27001e85d68146b7a9f81edf43526f21b89a0b2c2feb627697acc659edad0af",
    "standchara59_f": "db5e17b4e1cda9cc740e0dca5cd7adc47dac1d7dd5e5f5918172ecbbc942137e",
    "standchara60_f": "98a59e98434c2e4ed8911ce48794e67a2b22d3f2d2ff29408d3ee8307a026f6f",
    "standchara61_f": "09e50293361090ffeddad6f9a86c02d1d4eec49d3328d2a8be47e525a7a3f9a5",
    "standchara62_f": "1620805acfd25e924a7cce8fdcab003fd3ab0100191573cce87a0b1c59b2bf1c",
    "standchara63_f": "de7258027563d75e8ea6055fd7d3ac5cea93d7409e37e9bf7bdfd0e0d8ea19bc",
    "standchara65_f": "ea43ac29c713615c17cdc6b6219fa180e0f73f05ecfe921333a12b500e3586db",
    "standchara66_f": "8147a02f22b92073b5bb4faa053a35d9f9c07c00174501fb36de528d4a09dd0b",
    "standchara67_f": "80c11b05ccf51621b8db5c1219fad121e2a3c9f13cee9db73c7646905fc09fc6",
    "standchara68_f": "e8becc6021d5190f0b2e53f2cd29dbfa173913fb6896a3dbcee00772cb104242",
    "standchara69_f": "df7dff1cc55e5c2a42ab0f58c574245917fc0c8f591ccba0d2c681b2ce40250e",
    "standchara70_f": "c4fae916ee53e12c9d64fc8fc26cab486ac2130861275dcbae0f899fd29396c0",
    "standchara72_f": "21ddb13b91ea1b8823b0be6ddd21ec77136487ab66154a34cc5b1b2f69613c7f",
    "standchara73_f": "a1aaeb6fa7f16c754d5d70d98166922c62478c89c51eb1c899b84f82b54ecf87",
    "standchara74_f": "93d83cf8e9aec43ea5c4c1e9023cb91d5bafa2264ab580981eddd6af530e828c",
    "standchara75_f": "c8e3ea7f5fef78701077e8c102ce40bdc172687aaaa4b3b66b4ea2202064a480",
    "standchara76_f": "0e6c1b8e57153e4f17cf0891da46dd39b34c07628c13f0c3b8d29df49eae8b8a",
    "standchara77_f": "f4ddecad3f299516aa46b8f04fd055d28103ffaeae182e6c3556e774955747a7",
    "standchara17nch_f": "89fee1904e1a919d90f1a4eec96a8c8e4cf47f68587e1e29311abb2d463aedb6",
    "standchara20ch_f": "72b915ae73cc1acd23e8a2adc1d315eae707df5f00a08c1a857fcddac60398a8",
    "standchara27ch_f": "e7dc2346abaa6207d55559649d17b24adfb377e8116a3229770a0e254c521522",
    "standchara34ch_f": "60071b27b4ba57cb82624e285e50f6041da3b63100956374a932334ebd096957",
    "standchara41ch_f": "6125311536a1051c602aa6a7508c15c09edca75ac19d7de14dbf4fe74b49a340",
    "standchara64ch_f": "aa884bd47534f2cdb840aed35239d2eb776619afead1ffc324acb3857db1e8b7",
    "standmon099_00ch_f": "d3f23d45d80d10d39951e79d364b8db3156ed89ea53d34b5e49f68d572e0ef0f",
}
BATTLE_SOURCE_DIRS = {
    **dict.fromkeys(("bg_btl00a", "bg_btl00a_far", "bg_btl00a_book", "bg_btl01a", "bg_btl01a_book", "bg_btl02a", "bg_btl03a",
                     "bg_btl03b_mist",
                     "bg_btl04a", "bg_btl05a", "bg_btl06a", "bg_btl07a", "bg_btl08a", "bg_btl09a_far",
                     "bg_btl09a_cloud", "bg_btl09a", "bg_btl09a_book", "bg_btl11a", "bg_btl11a_book", "bg_btl12a",
                     "bg_btl99a", "bg_btl99b"), "bg"),
    **dict.fromkeys(("base", "phase", "space", "range_ch", "time_base", "life_base", "card_base", "cardempty", "ok",
                     "chat_base", "talk", "skill_base", "avatar_ch", "arrow_move", "num_btl_p", "panel_change", "think",
                     "chara_status", "message_bonus"), "game"),
    **dict.fromkeys(("op_hukidashi", "op_up", "op_down", "op_name"), "game/opening"),
    **dict.fromkeys(("move_f_ch", "move_b_ch", "move_s_ch", "move_c_ch"), ""),
}
RAGE_REBORN_PAWNS = (1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16, 17, 18, 19, 22, 24, 26, 27, 28)
MOVE_FACE_SOURCES = {
    "1": "standchara01_f", "21": "standchara03_f", "31": "standchara04_f",
    "82": "standchara09_f",
    "101": "standchara11_f", "111": "standchara12_f", "1004": "standmon002_00_f",
    "635": "standchara64_f", "701": "standchara71_f", "1008": "standmon003_01_f",
    "1001": "standmon001_00_f", "1007": "standmon003_00_f",
    "1079": "standmon028_00_f", "94": "standchara10_f",
    "1109": "standmon043_00_f", "1111": "standmon043_02_f",
    "1124": "standmon050_00_f",
    "20004": "standmon038_00_f", "20007": "standmon044_00_f",
    "20020": "standmon099_00_f", "20011": "standmon100_00_f",
    "1033": "standmon012_02_f", "1034": "standmon011_00_f",
    "1050": "standmon017_01_f", "2001": "standchara01n_f", "40001": "standmon3001_00_f",
    "30019": "standmon051_00_f",
    "30020": "standmon052_00_f",
    "30001": "standmon1001_00_f",
    "30035": "standmon1001_01_f",
    "30006": "standmon1002_00_f",
    "30010": "standmon1003_00_f",
    "30011": "standmon1003_01_f",
    "30012": "standmon1003_02_f",
    "30017": "standmon1004_00_f",
    "30018": "standmon1005_00_f",
    "30029": "standmon1006_00_f",
    "30028": "standmon1006_01_f",
    "30027": "standmon1006_02_f",
    "30033": "standmon1007_00_f",
    "30032": "standmon1007_01_f",
    "30031": "standmon1007_02_f",
    "30038": "standmon1008_00_f",
    "30037": "standmon1008_01_f",
    "30036": "standmon1008_02_f",
    "30042": "standmon1009_00_f",
    "30041": "standmon1009_01_f",
    "30040": "standmon1009_02_f",
    "30124": "standmon1010_00_f",
    "30123": "standmon1010_01_f",
    "30122": "standmon1010_02_f",
    "30127": "standmon1011_00_f",
    "30126": "standmon1011_01_f",
    "30125": "standmon1011_02_f",
    "30131": "standmon1012_00_f",
    "30130": "standmon1012_01_f",
    "30129": "standmon1012_02_f",
    "30135": "standmon1013_00_f",
    "30134": "standmon1013_01_f",
    "30133": "standmon1013_02_f",
    "401": "standchara41_f",
    "451": "standchara46_f",
    "471": "standchara48_f",
    "20006": "standmon040_00_f",
    "11": "standchara02_f",
    "41": "standchara05_f",
    "51": "standchara06_f",
    "61": "standchara07_f",
    "71": "standchara08_f",
    "121": "standchara13_f",
    "131": "standchara14_f",
    "141": "standchara15_f",
    "151": "standchara16_f",
    "161": "standchara17_f",
    "171": "standchara18_f",
    "181": "standchara19_f",
    "191": "standchara20_f",
    "201": "standchara21_f",
    "211": "standchara22_f",
    "221": "standchara23_f",
    "231": "standchara24_f",
    "241": "standchara25_f",
    "251": "standchara26_f",
    "261": "standchara27_f",
    "271": "standchara28_f",
    "281": "standchara29_f",
    "291": "kvgaleibb_f",
    "301": "standchara31_f",
    "311": "standchara32_f",
    "321": "standchara33_f",
    "331": "standchara34_f",
    "341": "standchara35_f",
    "351": "standchara36_f",
    "361": "standchara37_f",
    "371": "standchara38_f",
    "381": "standchara39_f",
    "391": "standchara40_f",
    "411": "standchara42_f",
    "421": "standchara43_f",
    "431": "standchara44_f",
    "441": "standchara45_f",
    "461": "standchara47_f",
    "481": "standchara49_f",
    "491": "standchara50_f",
    "501": "standchara51_f",
    "511": "standchara52_f",
    "521": "standchara53_f",
    "531": "standchara54_f",
    "541": "standchara55_f",
    "551": "standchara56_f",
    "561": "standchara57_f",
    "571": "standchara58_f",
    "581": "standchara59_f",
    "591": "standchara60_f",
    "601": "standchara61_f",
    "611": "standchara62_f",
    "621": "standchara63_f",
    "641": "standchara65_f",
    "651": "standchara66_f",
    "661": "standchara67_f",
    "671": "standchara68_f",
    "681": "standchara69_f",
    "691": "standchara70_f",
    "711": "standchara72_f",
    "721": "standchara73_f",
    "731": "standchara74_f",
    "741": "standchara75_f",
    "751": "standchara76_f",
    "761": "standchara77_f",
    # DropTable.currentFace(ex): a transformed character shows "<standImage>ch_f", keyed here by the stand name.
    "standchara17nch": "standchara17nch_f",
    "standchara20ch": "standchara20ch_f",
    "standchara27ch": "standchara27ch_f",
    "standchara34ch": "standchara34ch_f",
    "standchara41ch": "standchara41ch_f",
    "standchara64ch": "standchara64ch_f",
    "standmon099_00ch": "standmon099_00ch_f",
}
# These progression cards reuse their original character's standing and move art.
STAND_ALIASES = {"3": "1", "25": "21", "30": "21"}

# Source vector order in MapStageImage.as. Stages 8, 9 and 12 use the lake SWF.
TERRAIN = (
    "land_sl_gate", "land_sl_forest", "land_sl_road", "land_sl_lake",
    "land_sl_cemetery", "land_sl_village", "land_sl_wilderness", "land_sl_ruin",
    "land_sl_lake", "land_sl_lake", "land_ml_castle", "land_am_wasteland",
    "land_sl_lake", "land_am_stone", "land_al_arch", "land_end_throne",
)
# Label indexing in MapEventImage.as and MapSubEventImage.as.
EVENTS = ("enemy", "tbox_red_g", "tbox_green_s", "tbox_blue_s", "tbox_white_s", "jem_g", "enemy", "enemy_hl")
SUB_EVENTS = ("tbox_red_s", "tbox_red_g", "tbox_green_s", "tbox_blue_s", "tbox_white_s", "jem_g", "exp_s", "highlow")
# The normal starter CharaCards (1,21,31,101,111) have these character IDs.
STARTER_CHARACTERS = (1, 3, 4, 11, 12)
QUEST_STAGE_FRAME_RATE = 24 * 1.7  # QuestView.show and Unlight.SPEED in Main.as
QUEST_TURN_LIMIT = 18  # QuestController passes the original BATTLE_TIMEOUT_TURN.


def kind(tag):
    name = tag.tag.removeprefix(NS)
    # Some Flex SDK builds of SwfxPrinter label DefineShape4 (tag 83) as DefineShape6.
    return "DefineShape4" if name == "DefineShape6" else name


def translation(matrix):
    match = re.fullmatch(r"t(-?\d+),(-?\d+)", matrix)
    if not match:
        raise ValueError(f"Unsupported detail placement matrix {matrix!r}")
    return tuple(map(int, match.groups()))


def bounds(tag):
    value = tag.get("bounds")
    if re.fullmatch(r"\d+x\d+", value):
        return (0, 0, *map(int, value.split("x")))
    return tuple(map(int, re.findall(r"-?\d+", value)))


def timeline(container):
    """Follow PlaceObject2 replacements/retained attributes at each depth."""
    display = {}
    label = None
    for tag in container:
        name = kind(tag)
        if name in ("PlaceObject2", "PlaceObject3"):
            depth = int(tag.attrib["depth"])
            display[depth] = display.get(depth, {}) | tag.attrib
        elif name == "RemoveObject2":
            del display[int(tag.attrib["depth"])]
        elif name == "FrameLabel":
            label = tag.attrib["label"]
        elif name == "ShowFrame":
            yield label, [display[depth] for depth in sorted(display)]
            label = None


def nested_tags(data):
    offset = 4  # DefineSprite ID and frame count
    while offset + 2 <= len(data):
        header = unpack_from("<H", data, offset)[0]
        offset += 2
        tag, size = header >> 6, header & 63
        if size == 63:
            size = unpack_from("<I", data, offset)[0]
            offset += 4
        if tag == 0:
            return
        yield tag, data[offset:offset + size]
        offset += size


def color_flags(tag, data):
    flags = data[0]
    if not flags & 8:
        raise ValueError("SWF dump claims a color transform missing from PlaceObject")
    offset = 4 if tag == 70 else 3
    if tag == 70 and (data[1] & 8 or (data[1] & 16 and flags & 2)):
        offset = data.index(b"\0", offset) + 1  # optional class name
    if flags & 2:
        offset += 2  # optional character ID
    bit = offset * 8

    def read(count):
        nonlocal bit
        result = 0
        for _ in range(count):
            result = result * 2 + ((data[bit // 8] >> (7 - bit % 8)) & 1)
            bit += 1
        return result

    if flags & 4:
        for _ in range(2):  # optional scale and rotation
            if read(1):
                size = read(5)
                bit += 2 * size
        size = read(5)
        bit += 2 * size  # translation
        bit = ((bit + 7) // 8) * 8
    return read(2)  # HasAddTerms, HasMultTerms


def restore_empty_color_transforms(container, raw_tags):
    placements = [tag for tag in container if kind(tag) in ("PlaceObject2", "PlaceObject3")]
    if not any(tag.get("cxform") == "0r+0 0g+0 0b+0 0a+0" for tag in placements):
        return
    originals = ((tag, data) for tag, data in raw_tags if tag in (26, 70))
    for node, (tag, data) in zip(placements, originals, strict=True):
        if node.get("cxform") == "0r+0 0g+0 0b+0 0a+0" and color_flags(tag, data) == 0:
            # swfdump prints zero multipliers for omitted terms. In SWF they mean identity.
            node.set("cxform", "256r+0 256g+0 256b+0 256a+0")


CHAT_DUPLICATE_BITMAPS = {7: 5, 14: 12, 21: 19}


def chat_dump(source, raw_tags, swfdump):
    """Disambiguate Flex's duplicate bitmap objects without altering any visible pixels."""
    raw = source.read_bytes()
    body = decompress(raw[8:]) if raw[:3] == b"CWS" else raw[8:]
    first_tag = (5 + 4 * (body[0] >> 3) + 7) // 8 + 4
    xrgb = {unpack_from("<H", data)[0]: data for tag, data in raw_tags if tag == 20}
    contents = bytearray(body[:first_tag])
    for tag, data in raw_tags:
        if tag == 20:
            symbol = unpack_from("<H", data)[0]
            if symbol in CHAT_DUPLICATE_BITMAPS:
                duplicate = xrgb[CHAT_DUPLICATE_BITMAPS[symbol]]
                if data[2] != 5 or data[2:] != duplicate[2:]:
                    raise ValueError("Unexpected original chat bitmap alias")
                pixels = bytearray(decompress(data[7:]))
                pixels[0] ^= 1  # XRGB's reserved first byte is not a displayed channel.
                data = data[:7] + compress(pixels)
        size = len(data)
        contents.extend(pack("<H", (tag << 6) | min(size, 63)))
        if size >= 63:
            contents.extend(pack("<I", size))
        contents.extend(data)
    contents.extend(b"\0\0")  # End tag
    with TemporaryDirectory() as directory:
        path = Path(directory) / source.name
        path.write_bytes(b"FWS" + raw[3:4] + pack("<I", 8 + len(contents)) + contents)
        return subprocess.check_output([swfdump, "-encode", path])


@dataclass(frozen=True)
class Primitive:
    # Coordinates and bounds are kept in original twips until writing the PNG.
    bounds: tuple
    markup: str
    bitmap_id: int | None = None
    image: Image.Image | None = None


class Movie:
    def __init__(self, asset_root, name, swfdump, *, pin=None, dump_options=("-encode",)):
        if pin is None:
            directory = (Path("public/image/standchara") if name in MOVE_FACE_SOURCES.values()
                         else QUEST_DIR.parent / BATTLE_SOURCE_DIRS.get(name, "quest"))
            pin = (directory / f"{name}.swf", SOURCE_DIGESTS[name])
        path, digest = pin
        self.path = Path(path)
        self.source = source = asset_root / self.path
        self.digest = sha256(source.read_bytes()).hexdigest()
        if self.digest != digest:
            raise ValueError(f"Incorrect pinned digest for {self.path}")
        raw_tags = list(tags(source))
        layout = (chat_dump(source, raw_tags, swfdump) if name == "chat_base"
                  else subprocess.check_output([swfdump, *dump_options, source]))
        self.root = ElementTree.fromstring(layout)
        self.symbols = {tag.get("id"): tag for tag in self.root if "id" in tag.attrib}
        self.classes = {
            tag.attrib["className"]: tag.attrib["idref"]
            for tag in self.root.findall(f"{NS}SymbolClass/{NS}Symbol")
        }
        self.bitmaps, self.binary_ids = {}, {}
        # Flex renumbers display IDs in land_event.swf. Keep original binary IDs in the manifest.
        xml_definitions = (tag for tag in self.root if kind(tag) in DEFINITION_TAGS.values())
        binary_definitions = ((tag, data) for tag, data in raw_tags if tag in DEFINITION_TAGS)
        for node, (tag, data) in zip(xml_definitions, binary_definitions, strict=True):
            if kind(node) != DEFINITION_TAGS[tag]:
                raise ValueError(f"Definition order differs in SWF dump of {self.path}")
            xml_id = node.attrib["id"]
            self.binary_ids[xml_id] = unpack_from("<H", data)[0]
            if tag == 39:
                restore_empty_color_transforms(node, nested_tags(data))
            if tag not in (6, 20, 35, 36):
                continue
            if tag in (20, 36):
                if data[2] == 5:
                    original = decompress(data[7:])
                elif data[2] == 3:
                    color_bytes = 4 if tag == 36 else 3
                    original = decompress(data[8:])[color_bytes * (data[7] + 1):]
                else:
                    raise ValueError(f"Unsupported lossless bitmap in {self.path}")
            elif tag == 35:
                jpeg_length = unpack_from("<I", data, 2)[0]
                original = data[6:6 + jpeg_length]
            else:
                original = data[2:]
            if node.text is None and tag == 35:
                # SwfxPrinter prints DefineBitsJPEG3 without its data; the binary tag stays authoritative.
                self.bitmaps[xml_id] = (tag, data)
                continue
            xml_bytes = b"".join(b64decode(line) for line in node.text.split())
            if name == "chat_base" and self.binary_ids[xml_id] in CHAT_DUPLICATE_BITMAPS:
                xml_bytes = bytes([xml_bytes[0] ^ 1]) + xml_bytes[1:]
            if original != xml_bytes:
                raise ValueError(f"Bitmap contents differ in SWF dump of {self.path}")
            self.bitmaps[xml_id] = (tag, data)
        restore_empty_color_transforms(self.root, raw_tags)

    @cache
    def bitmap(self, bitmap_id):
        tag, data = self.bitmaps[bitmap_id]
        if tag == 6:
            return Image.open(BytesIO(data[2:])).convert("RGBA")
        if tag == 35:
            jpeg_length = unpack_from("<I", data, 2)[0]
            image = Image.open(BytesIO(data[6:6 + jpeg_length])).convert("RGB")
            rgb = image.tobytes()
            alpha = decompress(data[6 + jpeg_length:])
            pixels = zip(rgb[::3], rgb[1::3], rgb[2::3], alpha, strict=True)
            size = image.size
        else:
            size = unpack_from("<HH", data, 3)
            if data[2] == 3:
                original_id = self.binary_ids[bitmap_id]
                return Image.open(BytesIO(indexed_png(self.source, size=size, bitmap_id=original_id,
                                                       with_alpha=(tag == 36)))).convert("RGBA")
            argb = decompress(data[7:])
            if tag == 20:
                return Image.frombytes("RGB", size, argb, "raw", "XRGB").convert("RGBA")
            pixels = zip(argb[1::4], argb[2::4], argb[3::4], argb[::4], strict=True)
        straight = bytes(
            component
            for red, green, blue, alpha in pixels
            for component in (*[min(255, straight_component(value, alpha)) for value in (red, green, blue)], alpha)
        )
        if len(straight) != size[0] * size[1] * 4:
            raise ValueError(f"Unexpected bitmap byte count for {self.path} bitmap {bitmap_id}")
        return Image.frombytes("RGBA", size, straight)

    def instance(self, name):
        _, placements = next(timeline(self.root))
        if name is None:
            (only,) = placements
            return only
        return next(placement for placement in placements if placement.get("name") == name)

    def symbol(self, placement):
        reference = placement["idref"]
        return self.symbols[self.classes.get(reference, reference)]

    def original_id(self, placement):
        return self.binary_ids[self.symbol(placement).attrib["id"]]

    def frame(self, placement, selector):
        for index, (label, contents) in enumerate(timeline(self.symbol(placement)), 1):
            if selector in (index, label):
                return index, [self.offset(child, placement) for child in contents]
        raise ValueError(f"Missing frame {selector!r} in {self.path}")

    @staticmethod
    def offset(child, parent):
        x, y = translation(child["matrix"])
        dx, dy = translation(parent["matrix"])
        return child | {"matrix": f"t{x + dx},{y + dy}"}

    def state(self, button, state):
        return [
            self.offset(record.attrib, button) for record in self.symbol(button)
            if kind(record) == "buttonRecord" and state in record.attrib["states"].split(",")
        ]

    def primitives(self, placements):
        pieces, shapes = [], []
        for placement in placements:
            shape = self.symbol(placement)
            if kind(shape) == "DefineSprite":
                _, first_frame = self.frame(placement, 1)
                layers, nested_shapes = self.primitives(first_frame)
                pieces.extend(layers)
                shapes.extend(nested_shapes)
            else:
                shapes.append(self.original_id(placement))
                pieces.extend(self.shape(shape, translation(placement["matrix"])))
        return pieces, shapes

    def shape(self, shape, offset, ratio=0, *, outline_behind_fill=False, preserve_stroke_alpha=False):
        name = kind(shape)
        if name == "DefineMorphShape":
            if shape.find(f"{NS}fillstyle").get("type") == "0":
                return [solid_morph(shape, offset, ratio)]
            return [morph_start(shape, offset)]
        if name not in ("DefineShape", "DefineShape2", "DefineShape3", "DefineShape4"):
            raise ValueError(f"Unsupported detail shape {name}")
        x0, y0, x1, y1 = bounds(shape)
        dx, dy = offset
        extent = (x0 + dx, y0 + dy, x1 + dx, y1 + dy)
        pieces = []
        paths = shape_paths(shape)
        if outline_behind_fill:
            paths = sorted(paths, key=lambda item: kind(item[0]) != "linestyle")
        for style, path in paths:
            if kind(style) == "linestyle":
                flags = style.get("flags", "0")
                if flags not in ("0", "320", "640"):
                    raise ValueError(f"Unexpected line style {style.attrib}")
                stroke = {"320": 'stroke-linecap="butt"', "640": 'stroke-linecap="square" stroke-linejoin="round"',
                          "0": 'stroke-linecap="round" stroke-linejoin="round"'}[flags]
                color = style.attrib["color"]
                opacity = f' stroke-opacity="{hex_alpha(color)}"' if preserve_stroke_alpha else ""
                markup = (
                    f'<path d="{path}" fill="none" stroke="{color[:7]}"{opacity} '
                    f'stroke-width="{int(style.attrib["width"])}" {stroke} '
                    f'transform="translate({dx} {dy})"/>'
                )
            elif style.attrib["type"] == "0":
                markup = color_path(path, style.attrib["color"], dx, dy)
            elif style.attrib["type"] in ("16", "18", "19"):
                markup = gradient_path(path, style.attrib, dx, dy)
            elif style.attrib["type"] == "67":
                bitmap_id = style.attrib["idref"]
                image = self.bitmap(bitmap_id)
                matrix = re.fullmatch(r"s[\d.]+,[\d.]+ (t-?\d+,-?\d+)", style.attrib["matrix"])
                if not matrix:
                    raise ValueError(f"Unexpected bitmap fill matrix {style.attrib}")
                bx, by = translation(matrix[1])
                def matches_bitmap(rect):
                    return rect is not None and rect[:2] == (bx, by) and (
                        0 <= bx + image.width * TWIPS - rect[2] <= 2
                        and 0 <= by + image.height * TWIPS - rect[3] <= 2
                    )

                if not matches_bitmap((x0, y0, x1, y1)) and not matches_bitmap(bitmap_rectangle(path)):
                    raise ValueError(f"Unexpected rectangular image area in shape {shape.attrib}")
                left, top = bx + dx, by + dy
                width, height = image.width * TWIPS, image.height * TWIPS
                url = b64encode(png_bytes(image)).decode("ascii")
                markup = (
                    f'<image x="{left}" y="{top}" width="{width}" height="{height}" '
                    f'xlink:href="data:image/png;base64,{url}"/>'
                )
                pieces.append(Primitive((left, top, left + width, top + height), markup, self.binary_ids[bitmap_id], image))
                continue
            else:
                raise ValueError(f"Unexpected fill {style.attrib}")
            pieces.append(Primitive(extent, markup))
        return pieces


def bitmap_rectangle(path):
    if not re.fullmatch(r"M-?\d+,-?\d+(?: L-?\d+,-?\d+){4} Z", path):
        return None
    coords = tuple(map(int, re.findall(r"-?\d+", path)))
    x, y = sorted(set(coords[::2])), sorted(set(coords[1::2]))
    if len(x) == len(y) == 2 and len(set(zip(coords[::2], coords[1::2]))) == 4:
        return x[0], y[0], x[1], y[1]
    return None


def shape_paths(shape):
    """Turn the pinned SWF edge records into closed fills and open strokes."""
    styles = {"fillstyle": [], "linestyle": []}
    pending = defaultdict(list)
    sections = []
    left = right = stroke = None
    point = (0, 0)

    def flush():
        sections.extend((style, edges) for key, values in styles.items()
                        for index, style in enumerate(values) if (edges := pending.get((key, index))))

    for record in shape:
        name = kind(record)
        if name in styles:
            styles[name].append(record)
            continue
        if name == "styleChange":
            attrs = record.attrib
            if "dx" in attrs or "dy" in attrs:
                point = (int(attrs.get("dx", 0)), int(attrs.get("dy", 0)))
            if "fillStyle0" in attrs:
                left = int(attrs["fillStyle0"]) - 1
            if "fillStyle1" in attrs:
                right = int(attrs["fillStyle1"]) - 1
            if "lineStyle" in attrs:
                stroke = int(attrs["lineStyle"]) - 1
            if len(record):
                flush()
                pending.clear()
                styles = {key: record.findall(f"{NS}{key}") for key in styles}
            continue
        if name not in ("line", "curve"):
            raise ValueError(f"Unexpected edge record {name}")
        attrs = record.attrib
        control = (point[0] + int(attrs["cdx"]), point[1] + int(attrs["cdy"])) if name == "curve" else None
        end = ((control or point)[0] + int(attrs["dx"]), (control or point)[1] + int(attrs["dy"]))
        pending["fillstyle", left].append((end, point, control))
        pending["fillstyle", right].append((point, end, control))
        pending["linestyle", stroke].append((point, end, control))
        point = end
    flush()
    for style, segments in sections:
        yield style, edge_path(segments, closed=(kind(style) == "fillstyle"))


def edge_path(segments, *, closed):
    remaining = list(segments)
    commands = []
    while remaining:
        start, end, control = remaining.pop(0)
        commands.append(f"M{start[0]},{start[1]}")
        while True:
            commands.append(f"Q{control[0]},{control[1]} {end[0]},{end[1]}" if control else f"L{end[0]},{end[1]}")
            if end == start:
                if closed:
                    commands.append("Z")
                break
            index = next((index for index, item in enumerate(remaining) if item[0] == end), None)
            if index is None:
                if closed:
                    raise ValueError("Open fill in pinned quest art")
                break
            _, end, control = remaining.pop(index)
    return " ".join(commands)


def color_path(path, color, dx, dy):
    alpha = int(color[7:9], 16) / 255 if len(color) == 9 else 1
    return (
        f'<path d="{path}" fill="{color[:7]}" fill-opacity="{alpha}" fill-rule="evenodd" '
        f'transform="translate({dx} {dy})"/>'
    )


def gradient_path(path, style, dx, dy):
    matrix = " ".join(str(value) for value in swf_affine(style["matrix"]))
    radial = style["type"] in ("18", "19")
    tag = "radialGradient" if radial else "linearGradient"
    geometry = 'cx="0" cy="0" r="16384"' if radial else 'x1="-16384" y1="0" x2="16384" y2="0"'
    if style["type"] == "19":
        geometry += f' fx="{float(style["focalPoint"]) * 16384}" fy="0"'
    gradient = f"gradient-{sha256(repr(style).encode()).hexdigest()[:12]}"
    stops = style["gradient"].split()
    markup = "".join(
        f'<stop offset="{int(position) / 255}" stop-color="{color[:7]}" stop-opacity="{hex_alpha(color)}"/>'
        for position, color in zip(stops[::2], stops[1::2], strict=True)
    )
    return (
        f'<g transform="translate({dx} {dy})"><defs><{tag} id="{gradient}" gradientUnits="userSpaceOnUse" '
        f'{geometry} gradientTransform="matrix({matrix})">{markup}</{tag}></defs>'
        f'<path fill="url(#{gradient})" d="{path}"/></g>'
    )


def hex_alpha(color):
    return int(color[7:9], 16) / 255 if len(color) == 9 else 1


def solid_morph(shape, offset, ratio):
    """The TimeBase warning changes color with identical start/end outlines."""
    start, end = (shape.find(f"{NS}{edge}") for edge in ("start", "end"))
    coords = ("dx", "dy", "cdx", "cdy")
    start_edges = [(kind(edge), [edge.get(axis) for axis in coords]) for edge in start]
    end_edges = [(kind(edge), [edge.get(axis) for axis in coords]) for edge in end]
    if start_edges != end_edges:
        raise ValueError("Unsupported solid morph with moving edges")
    fill = shape.find(f"{NS}fillstyle")
    colors = [bytes.fromhex(fill.attrib[f"{edge}Color"][1:]) for edge in ("start", "end")]
    color = "#" + bytes(round(a + (b - a) * ratio / 65535) for a, b in zip(*colors, strict=True)).hex()
    outline = ElementTree.Element("outline")
    ElementTree.SubElement(outline, f"{NS}fillstyle")
    outline.extend(start)
    ((_, path),) = shape_paths(outline)
    dx, dy = offset
    x0, y0, x1, y1 = bounds({"bounds": shape.attrib["startBounds"]})
    return Primitive((x0 + dx, y0 + dy, x1 + dx, y1 + dy), color_path(path, color, dx, dy))


def clip_path(symbol, ratio, matrix):
    if kind(symbol) == "DefineMorphShape":
        # The localized distance indicators use axis-aligned rectangular reveals.
        if any([kind(edge) for edge in symbol.find(f"{NS}{side}")] != ["styleChange", *(["line"] * 4)]
               for side in ("start", "end")):
            raise ValueError("Unsupported distance mask outline")
        start = bounds({"bounds": symbol.attrib["startBounds"]})
        end = bounds({"bounds": symbol.attrib["endBounds"]})
        x0, y0, x1, y1 = (a + (b - a) * ratio / 65535 for a, b in zip(start, end, strict=True))
        return f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" transform="matrix({matrix})"/>'
    return "".join(f'<path d="{path}" transform="matrix({matrix})"/>' for _, path in shape_paths(symbol))


def morph_start(shape, offset):
    """Render the true first frame of the nested chest sparkle (morph ratio 0)."""
    fill = shape.find(f"{NS}fillstyle")
    match = re.fullmatch(r"s([\d.]+),([\d.]+) t0,0", fill.attrib["startMatrix"])
    if fill.attrib["type"] != "18" or not match:
        raise ValueError("Unexpected original chest sparkle gradient")
    sx, sy = map(float, match.groups())
    colors = fill.attrib["gradient"].split()
    stops = "".join(
        f'<stop offset="{int(position.split(",")[0]) / 255}" stop-color="{color[:7]}"/>'
        for position, color in zip(colors[::2], colors[1::2], strict=True)
    )
    # All source stroke widths and alphas are zero. The first edge record selects the radial fill.
    start = ElementTree.Element("start")
    ElementTree.SubElement(start, f"{NS}fillstyle")
    start.extend(shape.find(f"{NS}start"))
    ((_, outline),) = shape_paths(start)
    dx, dy = offset
    x0, y0, x1, y1 = bounds({"bounds": shape.attrib["startBounds"]})
    gradient = f'gradient-{shape.attrib["id"]}'
    markup = (
        f'<g transform="translate({dx} {dy})"><defs><radialGradient id="{gradient}" gradientUnits="userSpaceOnUse" '
        f'cx="0" cy="0" r="16384" gradientTransform="scale({sx} {sy})">{stops}</radialGradient></defs>'
        f'<path fill="url(#{gradient})" d="{outline}"/></g>'
    )
    return Primitive((x0 + dx, y0 + dy, x1 + dx, y1 + dy), markup)


def png_bytes(image):
    stream = BytesIO()
    image.save(stream, format="PNG", optimize=True)
    return stream.getvalue()


def native_function(library, name, result, *arguments):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = arguments
    return function


def rasterize_svg(markup, width, height):
    pointer, integer = ctypes.c_void_p, ctypes.c_int
    cairo = ctypes.CDLL("libcairo.so.2")
    rsvg = ctypes.CDLL("librsvg-2.so.2")
    gobject = ctypes.CDLL("libgobject-2.0.so.0")
    new_svg = native_function(rsvg, "rsvg_handle_new_from_data", pointer, ctypes.c_char_p, ctypes.c_size_t, pointer)
    draw = native_function(rsvg, "rsvg_handle_render_cairo", integer, pointer, pointer)
    release_svg = native_function(gobject, "g_object_unref", None, pointer)
    new_surface = native_function(cairo, "cairo_image_surface_create", pointer, integer, integer, integer)
    new_context = native_function(cairo, "cairo_create", pointer, pointer)
    destroy_surface = native_function(cairo, "cairo_surface_destroy", None, pointer)
    destroy_context = native_function(cairo, "cairo_destroy", None, pointer)
    callback = ctypes.CFUNCTYPE(integer, pointer, pointer, ctypes.c_uint)
    write_png = native_function(cairo, "cairo_surface_write_to_png_stream", integer, pointer, callback, pointer)
    output = BytesIO()

    @callback
    def collect(_, chunk, length):
        output.write(ctypes.string_at(chunk, length))
        return 0

    svg = new_svg(markup, len(markup), None)
    if not svg:
        raise ValueError("Unable to decode SVG for original quest vectors")
    surface = new_surface(0, width, height)  # CAIRO_FORMAT_ARGB32
    context = new_context(surface)
    try:
        if not draw(svg, context) or write_png(surface, collect, None):
            raise ValueError("Unable to rasterize original quest vectors")
    finally:
        destroy_context(context)
        destroy_surface(surface)
        release_svg(svg)
    return Image.open(output).convert("RGBA")


def rasterize(pieces, crop=None):
    if crop is not None:
        x0, y0, x1, y1 = crop
    elif len(pieces) == 1 and pieces[0].image is not None:
        first = pieces[0]
        return first.image, first.bounds[0] / TWIPS, first.bounds[1] / TWIPS
    else:
        x0 = min(piece.bounds[0] for piece in pieces)
        y0 = min(piece.bounds[1] for piece in pieces)
        x1 = max(piece.bounds[2] for piece in pieces)
        y1 = max(piece.bounds[3] for piece in pieces)
    width, height = ceil((x1 - x0) / TWIPS), ceil((y1 - y0) / TWIPS)
    markup = (
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'width="{width}" height="{height}" viewBox="{x0} {y0} {width * TWIPS} {height * TWIPS}">'
        + "".join(piece.markup for piece in pieces) + "</svg>"
    )
    image = rasterize_svg(markup.encode(), width, height)
    if image.size != (width, height) or not image.getbbox():
        raise ValueError("Quest detail vector rasterization failed")
    return image, x0 / TWIPS, y0 / TWIPS


def transformed(primitives, sx, sy, dx, dy):
    """Apply the source static frame's horizontal flip or trim-scale in twips."""
    for primitive in primitives:
        left, top, right, bottom = primitive.bounds
        x0, x1 = sorted((left * sx + dx, right * sx + dx))
        y0, y1 = sorted((top * sy + dy, bottom * sy + dy))
        markup = f'<g transform="matrix({sx} 0 0 {sy} {dx} {dy})">{primitive.markup}</g>'
        yield Primitive((x0, y0, x1, y1), markup, primitive.bitmap_id)


def swf_affine(matrix):
    kwargs = {term[0]: tuple(map(float, term[1:].split(","))) for term in matrix.split()}
    if set(kwargs) - {"s", "r", "t"}:
        raise ValueError(f"Unsupported HUD transform {matrix}")
    a, d = kwargs.get("s", (1, 1))
    b, c = kwargs.get("r", (0, 0))
    x, y = kwargs.get("t", (0, 0))
    return a, b, c, d, x, y


def placed_primitives(primitives, matrix):
    if matrix == "t0,0":
        return primitives
    a, b, c, d, dx, dy = swf_affine(matrix)
    if b == c == 0:
        return list(transformed(primitives, a, d, dx, dy))
    markup_matrix = f"matrix({a} {b} {c} {d} {dx} {dy})"
    result = []
    for primitive in primitives:
        left, top, right, bottom = primitive.bounds
        corners = [(a * x + c * y + dx, b * x + d * y + dy) for x in (left, right) for y in (top, bottom)]
        xx, yy = zip(*corners, strict=True)
        markup = f'<g transform="{markup_matrix}">{primitive.markup}</g>'
        result.append(Primitive((min(xx), min(yy), max(xx), max(yy)), markup, primitive.bitmap_id))
    return result


def color_transform(pieces, attributes):
    channels = re.fullmatch(r"(-?\d+)r([+-]\d+) (-?\d+)g([+-]\d+) (-?\d+)b([+-]\d+) (-?\d+)a([+-]\d+)", attributes)
    if not channels:
        raise ValueError(f"Unsupported HUD color transform {attributes}")
    values = tuple(map(int, channels.groups()))
    if values[6:] == (0, 0):
        return []
    if values[:6] == (256, 0, 256, 0, 256, 0) and values[7] == 0:
        if values[6] == 256:
            return pieces
        start, end = f'<g opacity="{values[6] / 256}">', "</g>"
    else:
        identifier = f"cx-{sha256(attributes.encode()).hexdigest()[:12]}"
        transfers = "".join(
            f'<feFunc{letter} type="linear" slope="{slope / 256}" intercept="{offset / 255}"/>'
            for letter, slope, offset in zip("RGBA", values[::2], values[1::2], strict=True)
        )
        start = (f'<defs><filter id="{identifier}" color-interpolation-filters="sRGB">'
                 f'<feComponentTransfer>{transfers}</feComponentTransfer></filter></defs>'
                 f'<g filter="url(#{identifier})">')
        end = "</g>"
    return [Primitive(piece.bounds, f"{start}{piece.markup}{end}", piece.bitmap_id) for piece in pieces]


def authored_primitives(source, placements, *, outline_behind_fill=False, preserve_stroke_alpha=False):
    """Resolve HUD sprites and Flash depth masks, preserving color transforms."""
    pieces, shapes = [], []
    clip = None
    for part in placements:
        symbol = source.symbol(part)
        depth = int(part["depth"])
        if clip and depth > clip[0]:
            clip = None
        if "clipDepth" in part:
            svg_matrix = " ".join(str(value) for value in swf_affine(part["matrix"]))
            paths = clip_path(symbol, int(part.get("ratio", 0)), svg_matrix)
            name = f"mask-{source.original_id(part)}-{depth}"
            clip = (int(part["clipDepth"]), name,
                    f'<defs><clipPath id="{name}" clipPathUnits="userSpaceOnUse">{paths}</clipPath></defs>')
            shapes.append(source.original_id(part))
            continue
        symbol_kind = kind(symbol)
        if symbol_kind == "DefineSprite":
            child_frame = part.get("spriteFrame", 1)
            children = list(timeline(symbol))[child_frame - 1][1]
            originals, nested_shapes = authored_primitives(source, children, outline_behind_fill=outline_behind_fill,
                                                           preserve_stroke_alpha=preserve_stroke_alpha)
            shapes.extend(nested_shapes)
        elif symbol_kind == "DefineButton2":
            children = [button.attrib for button in symbol if kind(button) == "buttonRecord"
                        and part.get("buttonState", "up") in button.attrib["states"].split(",")]
            originals, nested_shapes = authored_primitives(source, children, outline_behind_fill=outline_behind_fill,
                                                           preserve_stroke_alpha=preserve_stroke_alpha)
            shapes.extend(nested_shapes)
        elif symbol_kind == "DefineText" and all(hex_alpha(text.attrib["color"]) == 0 for text in symbol):
            continue
        else:
            originals = source.shape(symbol, (0, 0), int(part.get("ratio", 0)), outline_behind_fill=outline_behind_fill,
                                     preserve_stroke_alpha=preserve_stroke_alpha)
            shapes.append(source.original_id(part))
        transformed_parts = placed_primitives(originals, part["matrix"])
        if "cxform" in part:
            transformed_parts = color_transform(transformed_parts, part["cxform"])
        if clip:
            _, name, definitions = clip
            transformed_parts = [Primitive(piece.bounds, f'{definitions}<g clip-path="url(#{name})">{piece.markup}</g>',
                                           piece.bitmap_id) for piece in transformed_parts]
        pieces.extend(transformed_parts)
    return pieces, shapes


def extract(asset_root, art, swfdump, move_faces=(), battle_stages=(), character_change=False, battle_bonus=False, raid_hud=False, rage_pawns=False,
            chat_tabs=False, watch_avatar=False, hand_slot=False, fog=False):
    manifest_path = art / "sources.json"
    manifest = json.loads(manifest_path.read_text())
    if manifest["assetRevision"] != REVISION:
        raise ValueError("Quest art manifest uses a different asset revision")
    # The separate stage 0 tool also validates the castle SWF aliases used in stage 10.
    previous_stages = manifest.get("battle", {}).get("stages", {})
    castle_stages = {stage: previous_stages[stage] for stage in ("0", "10") if stage in previous_stages}
    castle_art = {name: layer for name, layer in manifest["layers"].items()
                  if castle_stages and name.startswith("quest-battle-stage00-")}
    selective = (move_faces or battle_stages or character_change or battle_bonus or chat_tabs or watch_avatar
                 or raid_hud or rage_pawns or hand_slot or fog)
    if not selective:
        manifest["layers"] = {
            name: layer for name, layer in manifest["layers"].items()
            if not name.startswith(("quest-detail-", "quest-battle-"))
        }

    @cache
    def movie(name):
        return Movie(asset_root, name, swfdump)

    def publish(source, name, content, geometry, coordinate_space, frame, **evidence):
        manifest["layers"][name] = dict(
            source=source.path.as_posix(), sourceSha256=source.digest, sourceFrame=frame,
            coordinateSpace=coordinate_space, **evidence, **geometry, sha256=sha256(content).hexdigest(),
        )
        (art / name).write_bytes(content)
        return dict(file=name, **geometry)

    def add(source, filename, placements, coordinate_space, frame=1, *, art_set="detail", **extra):
        pieces, shapes = source.primitives(placements)
        return add_pieces(source, filename, pieces, shapes, coordinate_space, frame, art_set, **extra)

    def add_pieces(source, filename, pieces, shapes, coordinate_space, frame, art_set, *, crop=None, **extra):
        image, x, y = rasterize(pieces, crop)
        geometry = dict(x=x, y=y, width=image.width, height=image.height)
        return publish(source, f"quest-{art_set}-{filename}.png", png_bytes(image), geometry,
                       coordinate_space, frame, shapeIds=shapes,
                       bitmapIds=[piece.bitmap_id for piece in pieces if piece.bitmap_id is not None], **extra)

    def battle_far_jpeg(far, filename):
        _, placements = next(timeline(far.root))
        (placed,) = placements
        (fill,) = far.symbol(placed).findall(f"{NS}fillstyle")
        bitmap_id = fill.attrib["idref"]
        format_tag, data = far.bitmaps[bitmap_id]
        if format_tag != 6:
            raise ValueError("Expected original complete JPEG stream for battle FarBG")
        image = far.bitmap(bitmap_id)
        dx, dy = translation(placed["matrix"])
        return publish(far, f"quest-battle-{filename}.jpg", data[2:],
                       dict(x=dx / TWIPS, y=dy / TWIPS, width=image.width, height=image.height), "stage", 1,
                       shapeIds=[far.original_id(placed)], bitmapIds=[far.binary_ids[bitmap_id]],
                       representation="unchanged SWF JPEG stream", sourceDepth=int(placed["depth"]))

    def layered_battle_background(stage, near_names):
        far_art = battle_far_jpeg(movie(f"bg_btl{stage}a"), f"stage{stage}-far")
        near = movie(f"bg_btl{stage}a_book")
        _, placements = next(timeline(near.root))
        near_parts = [
            add(near, f"stage{stage}-{name}", [placed], "stage", art_set="battle", sourceDepth=int(placed["depth"]))
            for name, placed in zip(near_names, placements, strict=True)
        ]
        return [dict(far_art, depth=0), *(dict(part, depth=3) for part in near_parts)]

    def far_scroll_band(far, filename, image_size):
        _, far_placements = next(timeline(far.root))
        pieces, shapes = far.primitives(far_placements)
        # FarBG draws the source into a transparent 760×350 BitmapData,
        # cropping any bitmap columns beyond its width before scrolling.
        (band,) = pieces
        width, height = image_size
        if band.bounds != (0, 0, width * TWIPS, height * TWIPS) or band.image.size != image_size:
            raise ValueError(f"Unexpected original far band in {far.path}")
        bitmap = Image.new("RGBA", (760, 350))
        bitmap.paste(band.image, (0, 0))
        motion = {"direction": -1, "stepsPerSecond": QUEST_STAGE_FRAME_RATE / 2}
        far_art = publish(far, f"quest-battle-{filename}.png", png_bytes(bitmap),
                          dict(x=0, y=0, width=760, height=350), "stage", 1,
                          shapeIds=shapes, bitmapIds=[band.bitmap_id], sourceDepth=1, scroll=motion)
        return dict(far_art, depth=0, scroll=motion)

    @cache
    def castle_scroll_band():
        return far_scroll_band(movie("bg_btl00a_far"), "stage02-far", (760, 273))

    def stage2_battle_layers():
        road = movie("bg_btl02a")
        _, road_placements = next(timeline(road.root))
        road_art = add(road, "stage02-road", road_placements, "stage", art_set="battle", sourceDepth=3)
        return [castle_scroll_band(), dict(road_art, depth=0)]

    def stage3_battle_layers():
        lake = movie("bg_btl03a")
        _, placements = next(timeline(lake.root))
        layer = add(lake, "stage03-lake", placements, "stage", art_set="battle", sourceDepth=3)
        return [dict(layer, depth=0)]

    def static_battle_layers(stage):
        source = movie(f"bg_btl{stage}a")
        _, placements = next(timeline(source.root))
        (terrain,) = placements
        if terrain["depth"] != "3" or source.original_id(terrain) != 2:
            raise ValueError(f"Unexpected original stage {stage} FarBG composition")
        # The shape adds a gradient and the opaque floor over its 760×567 JPEG.
        layer = battle_art(source, f"stage{stage}-far", placements, crop=(0, 0, 15200, 13600), sourceDepth=3)
        return [dict(layer, depth=0)]

    def stage9_battle_layers():
        sky = battle_far_jpeg(movie("bg_btl09a_far"), "stage09-sky")
        clouds = far_scroll_band(movie("bg_btl09a_cloud"), "stage09-cloud", (762, 256))
        terrain = movie("bg_btl09a")
        _, terrain_parts = next(timeline(terrain.root))
        fixed = battle_art(terrain, "stage09-terrain", terrain_parts, sourceDepths=[1, 3],
                           crop=(0, 980, 15200, 13600))
        near = movie("bg_btl09a_book")
        _, near_parts = next(timeline(near.root))
        overlay = battle_art(near, "stage09-near", near_parts, sourceDepth=1)
        return [dict(sky, depth=0), clouds, dict(fixed, depth=0), dict(overlay, depth=3)]

    def stage13_battle_layers():
        stone = movie("bg_btl12a")
        _, placements = next(timeline(stone.root))
        if [part["depth"] for part in placements] != ["3", "4"]:
            raise ValueError("Unexpected original stage 13 FarBG composition")
        # Both SWF layers live inside FarBG. NearBG is absent for stage 13.
        return [dict(battle_art(stone, f"stage13-{name}", [part], sourceDepth=int(part["depth"])), depth=0)
                for name, part in zip(("stone", "overlay"), placements, strict=True)]

    def throne_battle_layers(stage, name):
        throne = movie(name)
        (_, placements), = timeline(throne.root)
        pieces, shapes = authored_primitives(throne, placements)
        evidence = {}
        if stage == "16":
            # PlaceObject3 puts one ColorMatrixFilter on the first bitmap sprite.
            (filtered,) = (raw for tag, raw in tags(throne.source) if tag == 70)
            header = bytes.fromhex("060101000300000106")
            if len(filtered) != len(header) + 80 or not filtered.startswith(header) or placements[0].get("filters") != "6 ":
                raise ValueError("Unexpected color matrix placement in the original second throne")
            color_matrix = unpack_from("<20f", filtered, len(header))
            values = " ".join(str(value / 255 if i % 5 == 4 else value) for i, value in enumerate(color_matrix))
            first = pieces[0]
            markup = ('<defs><filter id="throne-color" color-interpolation-filters="sRGB">'
                      f'<feColorMatrix type="matrix" values="{values}"/></filter></defs>'
                      f'<g filter="url(#throne-color)">{first.markup}</g>')
            pieces[0] = Primitive(first.bounds, markup, first.bitmap_id)
            evidence["colorMatrix"] = {"sourceDepth": 1, "values": color_matrix}
        backdrop = add_pieces(throne, f"stage{stage}-throne", pieces, shapes, "stage", 1, "battle",
                              crop=(0, 0, 15200, 13600), sourceDepths=[int(part["depth"]) for part in placements],
                              **evidence)
        # FarBG shares the castle bitmap and places it behind the throne at y=263.
        band = castle_scroll_band()
        return [dict(band, y=263, scroll={**band["scroll"], "direction": 1}), dict(backdrop, depth=0)]

    stage_extractors = {
        "1": (lambda: layered_battle_background("01", ("near-foreground", "near-bottom")), "001"),
        "2": (stage2_battle_layers, "002"),
        "3": (stage3_battle_layers, "003"),
        "4": (lambda: static_battle_layers("04"), "004"),
        "5": (lambda: static_battle_layers("05"), "005"),
        "6": (lambda: static_battle_layers("06"), "006"),
        "7": (lambda: [dict(battle_far_jpeg(movie("bg_btl07a"), "stage07-far"), depth=0)], "007"),
        "8": (lambda: static_battle_layers("08"), "008"),
        "9": (stage9_battle_layers, "009"),
        "11": (lambda: layered_battle_background("11", ("near-bottom", "near-foreground")), "000"),
        "13": (stage13_battle_layers, "000"),
        # The throne land uses event 2, so DuelBGM falls back to its stage-0 track.
        "15": (lambda: throne_battle_layers("15", "bg_btl99a"), "000"),
        "16": (lambda: throne_battle_layers("16", "bg_btl99b"), "000"),
    }

    def stage_art(stages):
        return {stage: {"layers": stage_extractors[stage][0](),
                        "bgm": f"/public/sound/bgm/bgm{stage_extractors[stage][1]}.mp3"} for stage in stages}

    def battle_static_frame():
        source = movie("base")
        _, contents = next(timeline(source.root))
        pieces, shapes = [], []
        for part in contents:
            if int(part["depth"]) > 7:
                continue  # turn and turn_raid are live child sprites, apart from the base chrome.
            matrix = part["matrix"]
            scale = re.fullmatch(r"s(-?[\d.]+),(-?[\d.]+) (t-?\d+,-?\d+)", matrix)
            if scale:
                sx, sy = float(scale[1]), float(scale[2])
                dx, dy = translation(scale[3])
                objects, shape_ids = source.primitives([part | {"matrix": "t0,0"}])
                pieces.extend(transformed(objects, sx, sy, dx, dy))
            else:
                objects, shape_ids = source.primitives([part])
                pieces.extend(objects)
            shapes.extend(shape_ids)
        frame = add_pieces(source, "base-frame", pieces, shapes, "stage", 1, "battle", crop=(0, 0, 15200, 13600),
                           sourceDepths=list(range(1, 8)))
        return dict(frame, depth=4)

    def battle_art(source, filename, placements, frame=1, *, crop=None, outline_behind_fill=False,
                   preserve_stroke_alpha=False, **evidence):
        pieces, shape_ids = authored_primitives(source, placements, outline_behind_fill=outline_behind_fill,
                                               preserve_stroke_alpha=preserve_stroke_alpha)
        if crop:
            x0, y0, x1, y1 = crop
            pieces = [piece for piece in pieces if piece.bounds[0] < x1 and piece.bounds[1] < y1
                      and piece.bounds[2] > x0 and piece.bounds[3] > y0]
        if not pieces:
            return None
        return add_pieces(source, filename, pieces, shape_ids, "stage", frame, "battle", crop=crop, **evidence)

    def opening_art():
        opening = {}
        for key, name in (("up", "op_up"), ("down", "op_down")):
            source = movie(name)
            unique = {}
            track = []
            for frame, (_, placements) in enumerate(list(timeline(source.root))[:-1], 1):
                # Quest's Opening(false) hides the opposing avatar's smear.
                layers = [part for part in placements if part.get("name") != "blood_e"]
                signature = repr(layers)
                if signature not in unique:
                    unique[signature] = battle_art(source, f"opening-{key}-{frame:02}", layers, frame,
                                                    crop=(0, 0, 15200, 1120 if key == "up" else 13600))
                track.append(unique[signature])
            opening[key] = {"frames": track, "framesPerSecond": QUEST_STAGE_FRAME_RATE}
        source = movie("op_hukidashi")
        _, placements = next(timeline(source.root))
        opening["bubbles"] = {
            key: battle_art(source, f"opening-bubble-{key}", [{k: v for k, v in part.items() if k != "cxform"}],
                            sourceInstance=part["name"])
            for key, part in zip(("player", "foe"), placements, strict=True)
        }
        opening["dialogue"] = {
            "player": {"x": 50, "y": 30, "width": 290, "height": 180, "delayMs": 300},
            "foe": {"x": 435, "y": 30, "width": 290, "height": 180, "delayMs": 500},
        }
        source = movie("op_name")
        timeline_frames = list(timeline(source.root))
        opening["names"] = {}
        for key, number in (("3on3", 26), ("1on1", 55)):
            _, placements = timeline_frames[number - 1]
            lines = [part | {"spriteFrame": 6} if kind(source.symbol(part)) == "DefineSprite" else part
                     for part in placements]
            opening["names"][key] = battle_art(source, f"opening-name-{key}", lines, number, sourceLabel=key)
        return opening

    def duel_bonus_art():
        source = movie("message_bonus")
        # Flash moves the message and the count together as one clip.
        white_marks = source.instance("num_w")

        def bonus_with_marks(name, filename, box, count):
            motif = source.instance(name)
            mark = white_marks | {"spriteFrame": count}
            parts = [
                {"instance": name, "spriteId": source.original_id(motif), "frame": 1, **({"box": box} if box else {})},
                {"instance": "num_w", "spriteId": source.original_id(mark), "frame": count,
                 "box": [24, 17, 15 + 16 * (count - 1), 14]},
            ]
            return battle_art(source, filename, [motif, mark], sourceDepths=[int(motif["depth"]), 20],
                              sourceParts=parts)

        def mark_frames(name, stem, box, plain):
            # DuelBonusMessImage stops num_w on the bonus value for every type.
            frames = {}
            for count in range(1, 11):
                frames[str(count)] = bonus_with_marks(name, stem if count == plain else f"{stem}-{count}", box, count)
            # The final five source frames retain all ten visible marks.
            for count in range(11, 16):
                frames[str(count)] = frames["10"]
            return frames

        knockout_frames = mark_frames("bonus_cri", "bonus-knockout", [-1, 0, 114, 32], 3)
        feat_frames = mark_frames("bonus_fea", "bonus-feat", [-1, 0, 56, 31], 1)
        return {
            "firstAttack": bonus_with_marks("bonus_ini", "bonus-initial-damage", [7, -1, 134, 32], 1),
            "feat": feat_frames["1"],
            "featFrames": feat_frames,
            "knockout": knockout_frames["3"],
            "knockoutFrames": knockout_frames,
            "survivorFrames": mark_frames("bonus_sur", "bonus-survivor", None, 0),
        }

    def chat_art():
        source = movie("chat_base")
        chat = source.instance("chat_base")
        _, contents = next(timeline(source.symbol(chat)))
        # Quest constructs ChatArea(false), hiding the three separate input buttons.
        (plate,) = (part for part in contents if int(part["depth"]) == 1)
        return {
            "base": battle_art(source, "chat-base", [source.offset(plate, chat)], sourceInstance="chat_base"),
            "log": {"x": 168, "y": 560, "width": 285, "height": 68, "color": "#000000", "opacity": 0.63},
            "labels": [{"text": label, "x": 450, "y": y, "width": 60, "height": 20, "color": color}
                       for label, y, color in (("All", 565, "#ff3030"), ("Chat", 588, "#000000"),
                                               ("Game", 611, "#000000"))],
        }

    def chat_tab_art():
        # Game and Match construct ChatArea(true): ChatBase shows tab_a/b/c, and a click hides the chosen one.
        source = movie("chat_base")
        chat = source.instance("chat_base")
        _, contents = next(timeline(source.symbol(chat)))
        tabs = []
        for name in ("tab_a", "tab_b", "tab_c"):
            (part,) = (part for part in contents if part.get("name") == name)
            tabs.append(battle_button(source, f"chat-{name.replace('_', '-')}", source.offset(part, chat)))
        return tabs

    def chat_talk_art():
        # BaseCardFrameScene's ChatTalk plays talk.swf at alpha 0 from the duel start. Its clip reveals the
        # bubble over frames 1-7, then frame 40 loops back to frame 8, where one to four dots appear in turn.
        source = movie("talk")
        talk = source.instance(None)
        images, track = {}, []
        for frame, (_, contents) in enumerate(timeline(source.symbol(talk)), 1):
            if frame < 8:
                continue
            layers = [source.offset(part, talk) for part in contents if "clipDepth" not in part]
            key = ",".join(part["idref"] for part in layers)
            if key not in images:
                images[key] = battle_art(source, f"chat-talk-{len(images)}", layers, frame, sourceInstance="talk_1")
            track.append(images[key])
            if frame == 40:
                break
        return {"frames": track, "framesPerSecond": QUEST_STAGE_FRAME_RATE, "loopStartFrame": 8,
                "fadeInMs": 300, "holdMs": 500, "fadeOutMs": 500}

    def skill_art():
        source = movie("skill_base")
        base = source.instance("base")
        icon = source.instance("type")
        types = {}
        for label in ("atk", "deff", "mov"):
            frame, layers = source.frame(icon, label)
            types[label] = battle_art(source, f"skill-type-{label}", layers, frame,
                                      sourceInstance="type", sourceLabel=label)

        return {
            "base": battle_art(source, "skill-base", [base], sourceInstance="base", sourceLabel="dis"),
            "types": types,
            "player": {"x": 168, "y": 439, "step": 148}, "foe": {"x": 444, "y": 32, "step": -148},
            "labelOffset": {"x": 12, "y": 2, "width": 130, "height": 30},
        }

    def battle_button(source, filename, placement, *, layers=None):
        symbol = source.symbol(placement)
        records = {state: [part.attrib for part in symbol if kind(part) == "buttonRecord"
                           and state in part.attrib["states"].split(",")]
                   for state in ("up", "over", "down", "hitTest")}
        art = dict(layers or ())
        for state in ("up", "over", "down"):
            if state == "down" and records[state] == records["over"]:
                art[state] = art["over"]
            elif state not in art:
                art[state] = battle_art(source, f"{filename}-{state}", [placement | {"buttonState": state}],
                                        sourceInstance=placement.get("name"), sourceState=state)
        footprint, _ = authored_primitives(source, [placement | {"buttonState": "hitTest"}])
        x0 = min(part.bounds[0] for part in footprint)
        y0 = min(part.bounds[1] for part in footprint)
        x1 = max(part.bounds[2] for part in footprint)
        y1 = max(part.bounds[3] for part in footprint)
        art["hit"] = [x0 / TWIPS, y0 / TWIPS, (x1 - x0) / TWIPS, (y1 - y0) / TWIPS]
        return art

    def watch_avatar_art():
        # AvatarBase#watchView: a Watch spectator sees the "watch" sign and the "watchout" room-out button in place
        # of its own avatar, and DuelAvatars adds the host's name label (510, 660, 250x30, right aligned, white).
        avatar = movie("avatar_ch")
        sign = avatar.instance("watch")
        out = avatar.instance("watchout")
        return {
            "sign": battle_art(avatar, "avatar-watch-sign", [sign], sourceInstance="watch"),
            "roomOut": battle_button(avatar, "avatar-watch-out", out),
            "ownerName": {"x": 510, "y": 660, "width": 250, "height": 30, "color": "#FFFFFF", "align": "right"},
        }

    def hand_slot_glow():
        # cardempty.swf "add" (frames 2 to 15): this glow lies under the outline for ten frames while the outline's
        # color transform goes from white back to its own color.
        empty = movie("cardempty")
        _, contents = list(timeline(empty.root))[1]
        (glow,) = [placement for placement in contents if int(placement["depth"]) == 1]
        return battle_art(empty, "hand-empty-slot-glow", [{k: v for k, v in glow.items() if k != "cxform"}], 2,
                          sourceLabel="add", sourceDepth=1)

    def fog_mist():
        # GameView.fieldStatusUpdateHandler shows NearBG(BG.UBOS), bg_btl03b_mist.swf: one tile placed three times
        # under a mask, drifting right by its own width over the 239 frames of the root timeline.
        source = movie("bg_btl03b_mist")
        frames = [contents for _, contents in timeline(source.root)]
        mask, *tiles = frames[0]
        if len(frames) != 239 or "clipDepth" not in mask or len({tile["idref"] for tile in tiles}) != 1:
            raise ValueError("Unexpected mist timeline")
        (left, top), (last, _) = (translation(frame[1]["matrix"]) for frame in (frames[0], frames[-1]))
        tile = battle_art(source, "fog-mist", [tiles[0] | {"matrix": "t0,0"}], sourceDepth=int(tiles[0]["depth"]))
        x0, y0, x1, y1 = (int(value) for value in re.findall(r"-?\d+", mask_bounds(source, mask)))
        return {"tile": tile, "x": x0 / TWIPS, "y": y0 / TWIPS, "width": (x1 - x0) / TWIPS, "height": (y1 - y0) / TWIPS,
                "tileY": top / TWIPS, "shift": round((last - left) * 239 / 238 / TWIPS), "frameCount": 239,
                "framesPerSecond": QUEST_STAGE_FRAME_RATE}

    def mask_bounds(source, mask):
        return source.symbol(mask).attrib["bounds"]

    def raid_hud_art():
        # RaidView#battle: BaseCardFrame#setEndTurn stops the "turn_raid" child on the chosen turn count,
        # DuelAvatars#raidPointView shows AvatarBase's "raid_point" and RaidScoreNum / RaidDuelTime add their labels.
        base = movie("base")
        end = base.instance("turn_raid")
        count = len(list(timeline(base.symbol(end))))
        if count != 20:
            raise ValueError("Unexpected turn_raid timeline")
        avatar = movie("avatar_ch")
        point = avatar.instance("raid_point")
        return {
            "endTurn": {str(number): battle_art(base, f"raid-end-turn-{number:02}", [end | {"spriteFrame": number}],
                                                number, outline_behind_fill=True, sourceInstance="turn_raid",
                                                spriteId=base.original_id(end))
                        for number in range(1, count + 1)},
            "point": battle_art(avatar, "raid-point", [point], sourceInstance="raid_point"),
            "score": {"x": 510, "y": 645, "width": 170, "height": 100, "fontSize": 28, "color": "#444444",
                      "letterSpacing": 2, "align": "left", "source": "app/client/src/view/image/game/RaidScoreNum.as"},
            "time": {"x": 620, "y": 30, "width": 150, "height": 30, "fontSize": 24, "color": "#E0E0E0",
                     "letterSpacing": 2, "finishedFontSize": 14, "finishedText": "戰鬥結束",
                     "help": "渦戰鬥僅存可能時間。", "source": "app/client/src/view/scene/raid/RaidDuelTime.as"},
            "fadeMs": 500,
        }

    def rage_ranking_art():
        # RageRankingEffect: one QuestCharaImage per ranked character slides in from x 775 to 732 at y 175 + 34 * rank.
        def pawn(name, filename):
            source = movie(name)
            frames = list(timeline(source.root))
            if len(frames) != 1:
                raise ValueError(f"Expected one frame in pawn {source.path}")
            return add(source, filename, frames[0][1], "pawn")
        pawns = {"0": pawn("unit_mon01", "pawn-mon01")}
        pawns.update({str(number): pawn(f"unit_chara{number:02}", f"pawn-{number:02}") for number in range(1, 78)})
        # _SourceSetReborn: characters 9, 10 and 20 keep their first pawn, 21, 23 and 25 fall back to the monster.
        for number in range(1, 29):
            if number in RAGE_REBORN_PAWNS:
                pawns[str(4000 + number)] = pawn(f"unit_chara{number:02}n", f"pawn-{number:02}n")
            else:
                pawns[str(4000 + number)] = pawns[str(number)] if number in (9, 10, 20) else pawns["0"]
        return {"pawns": pawns, "rebornBase": 4000, "x": 775, "shownX": 732, "y": 175, "step": 34,
                "slideMs": 200, "holdMs": 2000, "staggerMs": 200, "standFadeMs": 300, "help": "Rage Ranking",
                "source": "app/client/src/view/scene/raid/RageRankingEffect.as"}

    def character_change_reserve():
        source = movie("chara_status")
        _, parts = next(timeline(source.root))
        base, = [part for part in parts if not part.get("name")]
        dead = source.instance("death")
        return {"base": battle_art(source, "reserve-tab-base", [base], sourceDepth=1),
                "dead": battle_art(source, "reserve-tab-dead", [dead], sourceInstance="death"),
                "offsets": {"player": [0, -32], "foe": [0, 240]},
                "labels": {"name": [8, 2, 130, 18], "hp": [138, -2, 30, 25], "level": [14, 19, 19, 14],
                           "attack": [61, 19, 19, 14], "defense": [100, 19, 19, 14], "maxHp": [150, 19, 19, 14]}}

    def character_change_art():
        source = movie("panel_change")
        _, placements = next(timeline(source.root))
        (plate,) = [part for part in placements if not part.get("name")]
        panel = battle_art(source, "change-panel", [plate], sourceDepth=1)
        left_button = source.instance("ok_a")
        right_button = source.instance("ok_b")
        if left_button["idref"] != right_button["idref"]:
            raise ValueError("Original character choice buttons use different art")

        def exact_button(name, placement):
            art = battle_button(source, name, placement)
            (hit,) = source.state(placement, "hitTest")
            x0, y0, x1, y1 = bounds(source.symbol(hit))
            dx, dy = translation(hit["matrix"])
            art["hit"] = [(x0 + dx) / TWIPS, (y0 + dy) / TWIPS, (x1 - x0) / TWIPS, (y1 - y0) / TWIPS]
            return art

        left = exact_button("change-choice", left_button)
        left_x, left_y = translation(left_button["matrix"])
        right_x, right_y = translation(right_button["matrix"])
        dx, dy = (right_x - left_x) / TWIPS, (right_y - left_y) / TWIPS
        right = {state: layer | {"x": layer["x"] + dx, "y": layer["y"] + dy}
                 for state, layer in left.items() if state != "hit"}
        x, y, width, height = left["hit"]
        right["hit"] = [x + dx, y + dy, width, height]
        close = exact_button("change-close", source.instance("close"))

        source = movie("think")
        root_frames = [parts for _, parts in timeline(source.root)]
        (child,) = root_frames[0]
        rotation = list(timeline(source.symbol(child)))
        if len(root_frames) != 7 or len(rotation) != 17:
            raise ValueError("Unexpected authored character change thinker timeline")
        # MainTimeline stops on 7; child frame17 immediately plays frame1.
        first_loop_index = len(root_frames) - 1
        rotation_length = len(rotation) - 1
        think_frames = []
        for tick in range(first_loop_index + rotation_length):
            root_frame = min(tick, first_loop_index)
            child_frame = tick % rotation_length + 1
            (part,) = root_frames[root_frame]
            think_frames.append(battle_art(source, f"change-think-{tick + 1:02}",
                                           [part | {"spriteFrame": child_frame}], root_frame + 1,
                                           preserve_stroke_alpha=True,
                                           spriteId=source.original_id(part), sourceSpriteFrame=child_frame))
        return {"panel": panel, "left": left, "right": right, "close": close,
                "animation": {"openMs": 500, "closeMs": 500},
                "think": {"frames": think_frames, "framesPerSecond": QUEST_STAGE_FRAME_RATE, "loopFrom": first_loop_index,
                          "fadeInMs": 500, "fadeOutMs": 500,
                          "position": {"playerX": [288, 184, 80, 184], "foeX": [472, 576, 680, 576], "y": 250}},
                "reserveTab": character_change_reserve()}

    def character_change_table():
        source = movie("space")
        (frame, placements), = [(number, parts) for number, (label, parts) in enumerate(timeline(source.root), 1)
                                if label == "change"]
        (part,) = placements
        child_frames = [parts for _, parts in timeline(source.symbol(part))]
        if frame != 22 or source.original_id(part) != 191 or any(parts != child_frames[0] for parts in child_frames):
            raise ValueError("Unexpected authored character change table")
        return {"layers": [battle_art(source, "table-change-01", [part], frame, sourceLabel="change",
                                      sourceDepth=1, spriteId=source.original_id(part))]}

    def move_face_art(card_ids):
        faces = {}
        for card_id in card_ids:
            source = movie(MOVE_FACE_SOURCES[card_id])
            face = source.instance("face")
            pivot = [value / TWIPS for value in translation(face["matrix"])]
            frame_data = list(timeline(source.symbol(face)))
            assert len(frame_data) == 23 and frame_data[0][0] == "face_in" and frame_data[12][0] == "face_out"
            (_, (first,)) = frame_data[0]
            layer = battle_art(source, f"move-face-{card_id}", [first | {"matrix": "t0,0"}],
                               sourceInstance="face", spriteId=source.original_id(face), sourceLabel="face_in")
            positions = []
            for _, contents in frame_data:
                if not contents:
                    positions.append(None)
                    continue
                (placed,) = contents
                if placed["idref"] != first["idref"]:
                    raise ValueError(f"Unexpected replacement of a move cut-in bitmap in {source.path}")
                x, y = translation(placed["matrix"])
                positions.append({"x": x / TWIPS, "y": y / TWIPS})
            faces[card_id] = {"image": layer, "pivot": pivot, "enter": positions[:12], "exit": positions[12:],
                              "framesPerSecond": QUEST_STAGE_FRAME_RATE}
        return faces

    if selective:
        if move_faces:
            faces = manifest["battle"]["hud"]["movePresentation"]["cutIns"]
            faces.update(move_face_art(move_faces))
            faces.update({alias: faces[original] for alias, original in STAND_ALIASES.items()})
        if battle_stages:
            manifest["battle"]["stages"].update(stage_art(battle_stages))
        if character_change:
            hud = manifest["battle"]["hud"]
            hud["characterChange"] = character_change_art()
            hud["table"]["change"] = character_change_table()
        if battle_bonus:
            manifest["battle"]["hud"]["bonus"].update(duel_bonus_art())
        if watch_avatar:
            manifest["battle"]["hud"]["movePresentation"]["watch"] = watch_avatar_art()
        if raid_hud:
            manifest["battle"]["hud"]["raid"] = raid_hud_art() | {
                key: value for key, value in manifest["battle"]["hud"].get("raid", {}).items() if key == "rage"}
        if rage_pawns:
            manifest["battle"]["hud"]["raid"]["rage"] = rage_ranking_art()
        if hand_slot:
            manifest["battle"]["hud"]["hand"]["slotGlow"] = hand_slot_glow()
        if fog:
            manifest["battle"]["hud"]["fog"] = {"mist": fog_mist()}
        if chat_tabs:
            manifest["battle"]["hud"]["chat"]["tabs"] = chat_tab_art()
            manifest["battle"]["hud"]["chat"]["talk"] = chat_talk_art()
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        return

    def move_presentation():
        avatar = movie("avatar_ch")
        _, avatar_root = next(timeline(avatar.root))
        # AvatarBase hides watch UI and the raid score in an ordinary Quest duel.
        (avatar_layer,) = [placement for placement in avatar_root if int(placement["depth"]) == 1]
        avatar_base = battle_art(avatar, "avatar-base", [avatar_layer], sourceDepth=1)

        arrow = movie("arrow_move")
        arrow_child = arrow.instance("arrow_right")
        arrows = {
            side: battle_art(arrow, f"move-result-{side}", [arrow_child | {"matrix": matrix}],
                             crop=(0, 0, 800, 1060), sourceInstance="arrow_right", sourceLabel="normal")
            for side, matrix in (("right", "t400,500"), ("left", "s-1.0,1.0 t400,500"))
        }
        faces = move_face_art(MOVE_FACE_SOURCES)
        faces.update({alias: faces[original] for alias, original in STAND_ALIASES.items()})
        return {
            "avatarBase": dict(avatar_base, depth=11), "avatarOrigin": [590, 473], "watch": watch_avatar_art(),
            "cutIns": faces,
            "arrows": arrows,
            "arrowLayout": {"playerX": 162, "foeX": 598, "y": 260, "step": 20,
                            "staggerMs": 100, "showMs": 200, "holdMs": 800, "hideMs": 200,
                            "cancelTargetX": 380},
            "distance": {"playerX": [288, 184, 80, 184], "foeX": [472, 576, 680, 576], "y": 416,
                         "durationMs": 300, "easing": "quadratic-in"},
        }

    def table_animation(source, key, placement, frame):
        frames = [contents for _, contents in timeline(source.symbol(placement))]
        # The root label stops; its child plays continuously, holding each drawing for two ticks.
        if len(frames) != 50 or frames[::2] != frames[1::2]:
            raise ValueError(f"Unexpected combat table animation in {source.path}: {key}")
        columns, width, height = 5, 760, 80
        x, y = 0, 256
        crop = tuple(n * TWIPS for n in (x, y, x + width, y + height))
        atlas = Image.new("RGBA", (columns * width, columns * height))
        shape_ids, bitmap_ids, sprite_frames = set(), set(), []
        for i in range(len(frames) // 2):
            child_frame = 2 * i + 1
            pieces, shapes = authored_primitives(source, [placement | {"spriteFrame": child_frame}])
            image, _, _ = rasterize(pieces, crop)
            atlas.paste(image, (i % columns * width, i // columns * height))
            shape_ids.update(shapes)
            bitmap_ids.update(piece.bitmap_id for piece in pieces if piece.bitmap_id is not None)
            sprite_frames.append(child_frame)
        sheet = publish(source, f"quest-battle-table-{key}-atlas.png", png_bytes(atlas),
                        {"x": x, "y": y, "width": atlas.width, "height": atlas.height}, "stage-atlas", frame,
                        shapeIds=sorted(shape_ids), bitmapIds=sorted(bitmap_ids), sourceLabel=key,
                        sourceDepth=1, spriteId=source.original_id(placement), sourceSpriteFrames=sprite_frames)
        return {"file": sheet["file"], "x": x, "y": y, "width": width, "height": height, "columns": columns,
                "frameCount": len(sprite_frames), "framesPerSecond": QUEST_STAGE_FRAME_RATE / 2,
                "loop": True, "layerIndex": 0}

    def battle_hud():
        phase = movie("phase")
        phase_frames = list(timeline(phase.root))
        phase_animation = {}
        # Each label plays through its authored MainTimeline stop() frame.
        phase_sections = (("blk", 1, 1), ("drw", 2, 13), ("mov", 14, 25),
                          ("atk_a", 26, 37), ("atk_b", 38, 49), ("atk_c", 50, 61),
                          ("def_a", 62, 73), ("def_b", 74, 85), ("def_c", 86, 96))
        for key, start, end in phase_sections:
            if phase_frames[start - 1][0] != key:
                raise ValueError(f"Unexpected Quest phase label: {key}")
            refs = [battle_art(phase, f"phase-{key}-{frame:02}", phase_frames[frame - 1][1], frame,
                               crop=(2640, 1160, 12560, 1480), sourceLabel=key) for frame in range(start, end + 1)]
            phase_animation[key] = {"frames": refs, "framesPerSecond": QUEST_STAGE_FRAME_RATE}

        space = movie("space")
        tables = {}
        combat_tables = ("atk", "atk_l", "atk_all", "def", "wait_atk", "wait_def")
        for frame, (key, placements) in enumerate(timeline(space.root), 1):
            if key not in ("blank", "drw_act", "drw_evt", "mov", "mov3on3", *combat_tables):
                continue
            layers = []
            for placement in placements:
                depth = int(placement["depth"])
                image = battle_art(space, f"table-{key}-{depth:02}", [placement], frame,
                                   sourceLabel=key, sourceDepth=depth)
                if image is not None:
                    if placement.get("blendmode") == "13":
                        image["blend"] = "overlay"
                    elif "blendmode" in placement:
                        raise ValueError("Unsupported Quest table blend mode")
                    layers.append(image)
            tables[key] = {"layers": layers}
            if key in combat_tables:
                if placements[0]["depth"] != "1" or layers[0].get("blend"):
                    raise ValueError(f"Unexpected base depth in Quest combat table: {key}")
                tables[key]["animation"] = table_animation(space, key, placements[0], frame)

        range_movie = movie("range_ch")
        middle = range_movie.instance("middle") | {"spriteFrame": 17}
        range_art = battle_art(range_movie, "range-middle", [middle], 17, sourceInstance="middle",
                               spriteId=range_movie.original_id(middle))
        ranges = {"middle": range_art}
        for name, frame in (("short", 21), ("long", 17), ("hiding", 17)):
            placement = range_movie.instance(name) | {"spriteFrame": frame}
            ranges[name] = battle_art(range_movie, f"range-{name}", [placement], frame,
                                      sourceInstance=name, spriteId=range_movie.original_id(placement))

        timer = movie("time_base")
        timer_shell = timer.instance("time_base")
        time_base = battle_art(timer, "time-base", [timer_shell], sourceInstance="time_base")
        time_warning = [battle_art(timer, f"time-warning-{frame:02}", [timer_shell | {"spriteFrame": frame}],
                                   frame, sourceInstance="time_base", sourceLabel="warning") for frame in range(2, 30)]
        life = movie("life_base")
        _, contents = next(timeline(life.root))
        health_base = battle_art(life, "health-base", contents)
        base = movie("base")
        turn = base.instance("turn")
        # The original black stroke surrounds the colored glyph instead of covering it.
        turns = {
            str(number): battle_art(base, f"turn-{number:02}", [turn | {"spriteFrame": number}], number,
                                    outline_behind_fill=True, sourceInstance="turn", spriteId=base.original_id(turn))
            for number in range(1, QUEST_TURN_LIMIT + 1)
        }

        hand = movie("card_base")
        _, contents = list(timeline(hand.root))[1]
        hand_base = battle_art(hand, "hand-base", contents, 2, sourceLabel="dis")
        empty = movie("cardempty")
        _, contents = next(timeline(empty.root))
        hand_slot = battle_art(empty, "hand-empty-slot", contents, sourceLabel="normal")

        done_movie = movie("ok")
        _, contents = next(timeline(done_movie.root))
        plate, done_button = contents
        done = {
            "plate": battle_art(done_movie, "done-plate", [plate]),
            **{state: battle_art(done_movie, f"done-{state}", [done_button | {"buttonState": state}],
                                  sourceInstance="button_ok", sourceState=state) for state in ("up", "over")},
        }
        done = battle_button(done_movie, "done", done_button, layers=done)
        buttons = {}
        for direction, key, x1, x3 in (("forward", "f", 412, 440), ("back", "b", 300, 272),
                                       ("stay", "s", 356, 328), ("change", "c", -1000, 384)):
            source = movie(f"move_{key}_ch")
            (_, (enabled,)), (_, (disabled,)) = list(timeline(source.root))[:2]
            buttons[direction] = {
                **{state: battle_art(source, f"button-{direction}-{state}", [enabled | {"buttonState": state}],
                                      sourceState=state) for state in ("up", "over")},
                "disabled": battle_art(source, f"button-{direction}-disabled", [disabled], 2, sourceState="disabled"),
                "x1v1": x1, "x3v3": x3, "y": 258,
            }
            buttons[direction] = battle_button(source, f"button-{direction}", enabled, layers=buttons[direction])
        points = movie("num_btl_p")
        digits = [battle_art(points, f"combat-point-{number}", placements, number + 1)
                  for number, (_, placements) in enumerate(list(timeline(points.root))[:10])]
        tables["change"] = character_change_table()
        return {
            "phase": {key: assets["frames"][-1] for key, assets in phase_animation.items()},
            "phaseAnimation": phase_animation,
            "phaseSound": "/public/sound/se/ulse12.mp3",
            "turn": turns,
            "table": tables,
            "characterChange": character_change_art(),
            "range": ranges,
            "time": {
                "base": time_base, "durationMs": 60000,
                "gauges": [{"x": x, "y": 338, "width": 353, "height": 2, "direction": direction}
                           for x, direction in ((355, -1), (405, 1))],
                "colors": ["#64ff32", "#ffcd32", "#ff0000"], "colorStops": [0, 0.6, 0.9], "warningAt": 0.33,
                "warning": {"frames": time_warning, "framesPerSecond": QUEST_STAGE_FRAME_RATE, "loop": True},
            },
            "health": {
                "base": health_base,
                "gauges": [{"x": x, "y": 436, "width": 354, "height": 3, "direction": direction}
                           for x, direction in ((0, 1), (760, -1))],
                "labels": {"player": {"x": 10, "y": 397, "width": 150, "height": 40, "align": "left"},
                           "foe": {"x": 600, "y": 397, "width": 150, "height": 40, "align": "right"}},
                "color": "#ff0000",
            },
            "hand": {"base": hand_base, "slot": hand_slot, "slotGlow": hand_slot_glow()},
            "fog": {"mist": fog_mist()},
            "done": done,
            "moveButtons": buttons,
            "movePresentation": move_presentation(),
            "combat": {"points": {"digits": digits, "playerX": 219, "foeX": 543, "y": 263, "digitWidth": 40}},
            "chat": chat_art(),
            "skills": skill_art(),
            "raid": raid_hud_art() | {"rage": rage_ranking_art()},
            "bonus": {"initial": 0, "x": 10, "y": 150, "width": 170, "height": 100,
                      "color": "#e0e0e0", "fontSize": 18, "letterSpacing": 2,
                      **duel_bonus_art()},
        }
    def hit_rect(source, placement):
        x0, y0, x1, y1 = bounds(source.symbol(placement))
        dx, dy = translation(placement["matrix"])
        return [(x0 + dx) / TWIPS, (y0 + dy) / TWIPS, (x1 - x0) / TWIPS, (y1 - y0) / TWIPS]

    def button(source, instance, filename):
        source_button = source.instance(instance)
        (hit,) = source.state(source_button, "hitTest")
        states = {
            state: add(source, f"{filename}-{state}", source.state(source_button, state), "stage",
                       sourceInstance=instance, buttonId=source.original_id(source_button), sourceState=state)
            for state in ("up", "over")
        }
        return dict(**states, hit=hit_rect(source, hit))

    def terrain_art(source, filename):
        disabled = source.instance("dis")
        _, (disabled_hit,) = source.frame(disabled, 1)
        enabled = source.instance("en")
        up, pulse = source.state(enabled, "up")
        over = source.state(enabled, "over")
        (hit,) = source.state(enabled, "hitTest")
        alpha = []
        for _, (part,) in timeline(source.symbol(pulse)):
            transform = re.fullmatch(r"256r\+0 256g\+0 256b\+0 (\d+)a\+0", part["cxform"])
            if not transform:
                raise ValueError(f"Unexpected terrain color transform in {source.path}")
            alpha.append(int(transform[1]) / 256)
        if len(alpha) != 31:
            raise ValueError(f"Unexpected terrain pulse duration in {source.path}")
        return {
            "dis": add(source, f"{filename}-dis", [disabled], "terrain", sourceInstance="dis"),
            "disabledHit": hit_rect(source, disabled_hit),
            "up": add(source, f"{filename}-up", [up], "terrain", sourceInstance="en", sourceState="up"),
            "over": add(source, f"{filename}-over", over, "terrain", sourceInstance="en", sourceState="over"),
            "hit": hit_rect(source, hit),
            "pulse": {
                "layer": add(source, f"{filename}-pulse", [pulse], "terrain", sourceInstance="en", sourceState="up",
                             spriteId=source.original_id(pulse)),
                "alpha": alpha,
                "framesPerSecond": QUEST_STAGE_FRAME_RATE,
            },
        }

    def pawn_art(character_id):
        source = movie(f"unit_chara{character_id:02}")
        frames = list(timeline(source.root))
        if len(frames) != 1:
            raise ValueError(f"Expected one frame in starter pawn {source.path}")
        return {"frames": [add(source, f"pawn-{character_id:02}", frames[0][1], "pawn")]}

    def frames(source, instance, selectors, filename, coordinate_space):
        placed = source.instance(instance)
        selected = {}
        for selector in selectors:
            index, objects = source.frame(placed, selector)
            selected[str(selector)] = add(
                source, f"{filename}-{selector}", objects, coordinate_space, index,
                sourceInstance=instance, spriteId=source.original_id(placed),
                **({"nestedAnimationFrame": 1} if any(kind(source.symbol(item)) == "DefineSprite" for item in objects) else {}),
                **({"sourceLabel": selector} if isinstance(selector, str) else {}),
            )
        return selected

    panel = movie("map_data")
    _, data = next(timeline(panel.root))
    detail = {
        "back": button(movie("btn_mapback_ch"), None, "back"),
        "commands": {
            key: button(movie("btn_quest"), instance, key)
            for key, instance in (
                ("start", "btn_map_start"), ("drop", "btn_map_drop"),
                ("present", "btn_map_pres"), ("quit", "btn_map_give"),
            )
        },
        "data": [
            add(panel, f"data-{key}", [placement], "stage", sourceDepth=int(placement["depth"]))
            for key, placement in zip(("plate", "label"), data, strict=True)
        ],
        "bases": frames(movie("map_base"), "map_base", range(1, 6), "base", "cell"),
        "terrain": {},
        "pawns": {str(character_id): pawn_art(character_id) for character_id in STARTER_CHARACTERS},
        "movement": {
            "x": [128, 224, 320], "startY": 76, "yByColumn": [140, 220, 300, 380, 460],
            "durationMs": 900 / 1.7, "easing": "sine-in-out",
        },
        "paths": {
            side: frames(movie(f"map_pass_{side}"), f"map_pass_{side}", range(1, count + 1),
                         f"path-{side}", "path")
            for side, count in (("left", 4), ("center", 11), ("right", 4))
        },
        "events": frames(movie("land_event"), "event", dict.fromkeys(EVENTS), "event", "terrain"),
        "subEvents": frames(movie("land_subevent"), "subevent", dict.fromkeys(SUB_EVENTS), "sub-event", "terrain"),
        "eventByTreasure": list(EVENTS),
        "subEventByTreasure": list(SUB_EVENTS),
    }
    terrains = {}
    for stage, stem in enumerate(TERRAIN):
        if stem not in terrains:
            terrains[stem] = terrain_art(movie(stem), stem.replace("_", "-"))
        detail["terrain"][str(stage)] = terrains[stem]

    manifest["detail"] = detail
    stages = {**castle_stages, **stage_art(stage_extractors)}
    manifest["battle"] = {
        "stages": stages,
        "common": [battle_static_frame()],
        "commonEntry": {"durationMs": 500, "easing": "sine-out"},
        "hud": battle_hud(),
        "opening": opening_art(),
        "transition": {
            "source": "app/client/src/view/scene/common/Transition.as",
            "width": 760, "height": 680, "framesPerSecond": QUEST_STAGE_FRAME_RATE,
            "mask": {"baseX": 100, "baseY": 100, "octaves": 5, "stitch": False, "fractal": True,
                     "channel": 1, "grayScale": True, "seedUpperBound": 10000},
            "thresholdFactor": 0.06, "thresholdMax": 0xffffff, "lastThresholdTest": 0xdfffff, "thresholdUpdates": 34,
            "delayAfterDetermineMs": 1100,
        },
    }
    manifest["layers"].update(castle_art)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    count = sum(name.startswith(("quest-detail-", "quest-battle-")) for name in manifest["layers"])
    print(f"Extracted {count} quest detail and battle images.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("asset_root", type=Path)
    parser.add_argument("art_dir", type=Path)
    parser.add_argument("--swfdump", default="swfdump", help="Apache Flex SDK swfdump")
    parser.add_argument("--move-face", action="append", choices=MOVE_FACE_SOURCES,
                        help="refresh only this cut-in in an existing output (repeatable)")
    parser.add_argument("--battle-stage", action="append",
                        choices=("1", "2", "3", "4", "5", "6", "7", "8", "9", "11", "13", "15", "16"),
                        help="refresh only this battle stage in an existing output (repeatable)")
    parser.add_argument("--character-change", action="store_true",
                        help="refresh only the source character change scene artwork")
    parser.add_argument("--chat-tabs", action="store_true", help="refresh only the Game/Match chat tab buttons")
    parser.add_argument("--watch-avatar", action="store_true",
                        help="refresh only the Watch spectator sign and room-out button")
    parser.add_argument("--rage-pawns", action="store_true",
                        help="Only add the Rage Ranking pawns of every character to an existing manifest")
    parser.add_argument("--raid-hud", action="store_true",
                        help="Only add the Raid duel turn limit, POINTS plate and label boxes to an existing manifest")
    parser.add_argument("--hand-slot", action="store_true",
                        help="Only add the glow of a newly added empty hand slot to an existing manifest")
    parser.add_argument("--fog", action="store_true",
                        help="Only add the mist of a fog field status to an existing manifest")
    parser.add_argument("--battle-bonus", action="store_true",
                        help="refresh only the duel bonus message artwork")
    args = parser.parse_args()
    extract(args.asset_root, args.art_dir, args.swfdump, args.move_face, args.battle_stage,
            args.character_change, battle_bonus=args.battle_bonus, raid_hud=args.raid_hud, rage_pawns=args.rage_pawns, chat_tabs=args.chat_tabs,
            watch_avatar=args.watch_avatar, hand_slot=args.hand_slot, fog=args.fog)
