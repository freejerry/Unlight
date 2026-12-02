#!/usr/bin/env python3
"""Extract the pinned Quest standing, card and battle dice artwork."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from PIL import Image, ImageChops

from extract_character_card_art import (
    DisplayList, FRAME as CHARACTER_FRAME, OVERLAYS as CHARACTER_OVERLAYS, REVISION,
    bitmap, checked_source, matrix, timeline,
)
from extract_quest_detail_art import QUEST_STAGE_FRAME_RATE, STAND_ALIASES, kind, png_bytes, rasterize_svg
from source_stage_art import tags


STANDS = {
    "1": ("public/image/standchara/standchara01.swf", "a3e0bb317c4461f1ccb8e70f702e5f35289bd199e75f8cb7f24402cdcee8c85d"),
    "21": ("public/image/standchara/standchara03.swf", "eae5c64037ec904ed201848294505ef9b063eaf8aa53047785c1fff17a28d09f"),
    "31": ("public/image/standchara/standchara04.swf", "08e4852fae9b535e48d64cd8f1947bc827c92ccb24b1cba60b2fc692ef591d56"),
    "82": ("public/image/standchara/standchara09.swf", "d3804c5827ee973399f6f2a5b7d3d055b3396ec0387d302e78bc99dde117d41f"),
    "101": ("public/image/standchara/standchara11.swf", "4f5c75140959ab31e0ed94f2633fac47b619475fa39367b452addbbdcc4bf6c2"),
    "111": ("public/image/standchara/standchara12.swf", "834bb986487b05085ee91a90d36a260701027527c6383382ffd2e7b64ca85ad1"),
    "401": ("public/image/standchara/standchara41.swf", "733b87f07549b9a2323fb532e754af50b46ac93e22d0b601d67fdad27d118794"),
    "451": ("public/image/standchara/standchara46.swf", "00f32fdd06d9137f06643c5009d6cb62a4c276460565a2c44045cac39bf3e559"),
    "471": ("public/image/standchara/standchara48.swf", "6e3b285aed6c8d78294c63c2f700112adff4d612b3c8b17a2e3628dda6693459"),
    "635": ("public/image/standchara/standchara64.swf", "cf4ea175371b245509fe54efddb81e868e4d2e8715012fa6518c1df248b5901b"),
    "701": ("public/image/standchara/standchara71.swf", "42d71d092d42d0d36efccb783439424bf03c2a83391e434c66c8577264166c9c"),
    "1004": ("public/image/standchara/standmon002_00.swf", "197fdd0e24b0b7036a9d89acfe3bed7e5cdb938cd588f204893ab26e4b981f9e"),
    "1001": ("public/image/standchara/standmon001_00.swf", "c5a506de29a9f7b20267dc2bbc8a45b4219cf3f212dc05867ecab63c1a58dd6c"),
    "1007": ("public/image/standchara/standmon003_00.swf", "0a19be4040f63c9d9084c45eb950845b1fbefbca263fbeda77e2cc0074817133"),
    "1008": ("public/image/standchara/standmon003_01.swf", "b111ef223e2b45f4a421b25ebbc41a4369f091b6b2bd5fd57def1ee02d601c9b"),
    "1079": ("public/image/standchara/standmon028_00.swf", "612f16d0a1020ced7e7415e89963b8e46bc56f7e0882ced28e6f8ad37cdeee36"),
    "1109": ("public/image/standchara/standmon043_00.swf", "2de232126ebe2a84b7b7a7cd8ce156360367047c590d2861e74de3f489e61880"),
    "1111": ("public/image/standchara/standmon043_02.swf", "1a345b931dcfb040d69e93ac34c0623120c1eba7135b34c15a13a970799efd71"),
    "1124": ("public/image/standchara/standmon050_00.swf", "6b15f9f4743aa1011bc71fc4b27bf0b761fc19de1c4ead33253ee94cf848f02c"),
    "2001": ("public/image/standchara/standchara01n.swf", "871e7893c71e33e8953b5e3866aacce0b8226a877eadde3e8b3e27381780201d"),
    "20004": ("public/image/standchara/standmon038_00.swf", "09538f86c114ea428ee388d91cdadf73ab7807b64b11ae3a94b809fde4699b62"),
    "20006": ("public/image/standchara/standmon040_00.swf", "f3994b9e2855638c857a36488d7c9cc504fa6c6dd8989f84bb2c74ab835f8c57"),
    "20007": ("public/image/standchara/standmon044_00.swf", "a94e404e2686493fdd91126837d02beca17a15877ffe6b19bebc35b49b7324e6"),
    "20020": ("public/image/standchara/standmon099_00.swf", "b49cf48eb978441dfdabcdbc6b88481f481943de59411091c7dec7d47d45bd83"),
    "20011": ("public/image/standchara/standmon100_00.swf", "704df85c855e593d199baf703477f7d49cb355774677dbb3b3787934213a5d3e"),
    "94": ("public/image/standchara/standchara10.swf", "78f0cdbec2ed5a1bd1d40222daced9a471503458ff8711a9eca11dbf24316496"),
    "1033": ("public/image/standchara/standmon012_02.swf", "63c711be1ef980383a840ab2ab6b4722ef22430dd435a9c11e9b1eac7b6a6331"),
    "1034": ("public/image/standchara/standmon011_00.swf", "e7461ee4e85f105e0dd55b40a27fc9ed123fcbaa195a907c1513070bc03c49e5"),
    "1050": ("public/image/standchara/standmon017_01.swf", "1c45b58505ec493aa092c29c84861d1104d14751da09f5e822a4d7ec4ba9b2c8"),
    "40001": ("public/image/standchara/standmon3001_00.swf", "b351ce935a3745813e249bfc844b0c2b185c035d9c7dac83b5d290c5ee17015b"),
    # Raid bosses: every stand image a ProfoundData core monster deck uses.
    "30019": ("public/image/standchara/standmon051_00.swf", "ca2f4e1f49354eb3a80a6195a675867090d62abc4b55875d68a446cdfa0f03a5"),
    "30020": ("public/image/standchara/standmon052_00.swf", "041f5eb9ce24df468fd566d97d026a38774272de0bf29a0ef3f9c136bbc7f4c9"),
    "30001": ("public/image/standchara/standmon1001_00.swf", "42c8aec18b7cbb602e3b5a0645010acb20659351fad9fad1fc40edbaf22c1fd4"),
    "30035": ("public/image/standchara/standmon1001_01.swf", "34ff26e93dd8708bd9f3ca6066aa3aee6c24d1791d5753b6bd0963b2c7ac92e9"),
    "30006": ("public/image/standchara/standmon1002_00.swf", "bcab191ff5da6b298dbadec4890e0e3bc1ad41deff497ed0c70eac3f1b295b3e"),
    "30010": ("public/image/standchara/standmon1003_00.swf", "1964d468d1793340da44336c154bc978599898eed18c761f67fd0f15debfe077"),
    "30011": ("public/image/standchara/standmon1003_01.swf", "e14714c003eb5a44f257f0b3b61aae1d455abb9d97ed1963321c0bbe22ebd373"),
    "30012": ("public/image/standchara/standmon1003_02.swf", "f253e740d3dea4aabdbdecafddc70cd88f6f55f2db269a9420294f5fc7595f64"),
    "30017": ("public/image/standchara/standmon1004_00.swf", "b41f0bc8824512eb75b9c82625b272c3b8f5c71d5d5027dc4beaadc31f9351ee"),
    "30018": ("public/image/standchara/standmon1005_00.swf", "2112873bd684a19ac43d4e1b168e780a305f62cdc9abc7721f06f2a0eba34c8c"),
    "30029": ("public/image/standchara/standmon1006_00.swf", "9bb6bad1b7170efb49c4a474b710672047c691b83c6fa728e528dd4dd85045d1"),
    "30028": ("public/image/standchara/standmon1006_01.swf", "653b004100ef29433fdc53a4e8ac2fd9b26a1dd118dc0df14f237efda360dc7e"),
    "30027": ("public/image/standchara/standmon1006_02.swf", "ce71e603b6062582c4ec2638573672fa4221bf18e724888496de2ba9418a709b"),
    "30033": ("public/image/standchara/standmon1007_00.swf", "6e817cf9b24e6d6e30f01816af948b275cf7b03021fca7f7a64049671e0c437a"),
    "30032": ("public/image/standchara/standmon1007_01.swf", "61a3a5fc022e8669a4bec78e0378ca1a67a118a5b6e1588e206a7b1f8eedadff"),
    "30031": ("public/image/standchara/standmon1007_02.swf", "0b0a91321441e31582dc981331177f2d53f85be032113fad40eb6ac887460fa8"),
    "30038": ("public/image/standchara/standmon1008_00.swf", "d34f70fddb94f48d2e3dd6a47a1fd1614cc71175714ec6db0e273bd86bb3fa39"),
    "30037": ("public/image/standchara/standmon1008_01.swf", "caaa140db3e1678b2fe5391a99867dd6b164e3a45b7125b6a3dfae8d2053ac0e"),
    "30036": ("public/image/standchara/standmon1008_02.swf", "4444072e54fa2607369ee7c96a65029ae377c9fa3e5e4073b03946a33555666d"),
    "30042": ("public/image/standchara/standmon1009_00.swf", "7fd4316a3b4a267b22e24352d8aa565dfa7cea50f98a020f521b516c249309e2"),
    "30041": ("public/image/standchara/standmon1009_01.swf", "ae7aea3f7733570c21d7f314b2b47f25653274997753ac67d3c9a3f43475047c"),
    "30040": ("public/image/standchara/standmon1009_02.swf", "42da24d0458ea91668403a0cc1eedada02d791846fabcb56c4f05a5e24d46fcf"),
    "30124": ("public/image/standchara/standmon1010_00.swf", "dafeb61c348568e6333e17f237306e9ee0cb222445c9fe70bfc05a7c95bbd6a2"),
    "30123": ("public/image/standchara/standmon1010_01.swf", "a826182ffa6a89a8d6bafe2d93da60266bd6c5640185e61130f43dbabc7ff3ef"),
    "30122": ("public/image/standchara/standmon1010_02.swf", "de7cf695fb07d25bd9d3eaaff9151dc17b5e36cf726c814a3ae1de2143d7b5bf"),
    "30127": ("public/image/standchara/standmon1011_00.swf", "55212ccf4f9291668d9353443df0365e89b19c702b71c89646a8a980f323672a"),
    "30126": ("public/image/standchara/standmon1011_01.swf", "11f70f4f5ace325e0d569f41b8e6ecb5ff84aab2db1259e9c9e9d744369d4272"),
    "30125": ("public/image/standchara/standmon1011_02.swf", "f1cb6970a09ee98b0a81682a0b4294d1bc985b31b1b80b24324195c4efceb998"),
    "30131": ("public/image/standchara/standmon1012_00.swf", "d4ae59034ce03ce73a792ae9a69f8b0b0b9111cd6cf0d5084ea83ad88683fb51"),
    "30130": ("public/image/standchara/standmon1012_01.swf", "19cb001e912241548ff281ee100ac356ef7d8c6e7725c5eeb69100a5e15b2f25"),
    "30129": ("public/image/standchara/standmon1012_02.swf", "bd39b1eeaa7812da674701dc7e130616ab9f41b98310544480d719703cee2d34"),
    "30135": ("public/image/standchara/standmon1013_00.swf", "41d31a6fb32379e86cb20f2afa7a8037b67137e61c595ea12dc7155ba2abe27d"),
    "30134": ("public/image/standchara/standmon1013_01.swf", "40534467f26c1911c93c1148eabf8314da7cb4e2d1260a96f4e6e26c84eae875"),
    "30133": ("public/image/standchara/standmon1013_02.swf", "7d59f28fa7c9b770ec3e549204a614be237d1a8cc468a6a1b6d88bdc2ce42801"),
    # Remaining playable characters, one representative CharaCard per original stand_image.
    "11": ("public/image/standchara/standchara02.swf", "4840f86a677e57fd41aa47b98d06419e16bf178e1527dcbabaa3cfb402d53223"),
    "41": ("public/image/standchara/standchara05.swf", "c183263cc768c7b567731ca82b3857e3cbcdf0d4f8ca545c1f08f68d2b5bda28"),
    "51": ("public/image/standchara/standchara06.swf", "fbb1665e7210f74310921406e7ae2657e734a289592a7247dde47ebea6e0f264"),
    "61": ("public/image/standchara/standchara07.swf", "9211d42cc1165670bb2b357ba8bf27fae83565072a8b744af2527c896d9adc14"),
    "71": ("public/image/standchara/standchara08.swf", "92f83b189891750adc8debe787368406a24d80dd908e5e9611ba022e7c2ef1c5"),
    "121": ("public/image/standchara/standchara13.swf", "89bd7bf554b5a3b67f800478819d32ae91407ad5a9de5e20ea8f3578e1021c4b"),
    "131": ("public/image/standchara/standchara14.swf", "fb46c79ef3d89ffe526ec2ec8805ab0563bee25bf3dec7c09b2311f9e55520c8"),
    "141": ("public/image/standchara/standchara15.swf", "6b92828cf28d19b121cc376981488a5e98d3f6573faadff5de26d994c7374f7f"),
    "151": ("public/image/standchara/standchara16.swf", "578408b6a3f994d026b1b1f1a9eccbcba4e314163250573838a1a93f92b20094"),
    "161": ("public/image/standchara/standchara17.swf", "c6c1650fef378bb4e251dc4febbf6c488b774fe4315694e8f4534dc266884ebd"),
    "171": ("public/image/standchara/standchara18.swf", "82de50c3811998444d0203a832df53ce9f52c58cbfc01288f1b3f502e53f9b0c"),
    "181": ("public/image/standchara/standchara19.swf", "e3d51e10b31dddd91d3a3b269e8d1c3c9bc07dedd472fc02c64e5093ba31c0f1"),
    "191": ("public/image/standchara/standchara20.swf", "0b5365fa0ee735ac301c8c137d80af651a2a2f0013201b902d942da02dd847a3"),
    "201": ("public/image/standchara/standchara21.swf", "cf476d474b953175488361f8de350593f04254edf07f693073063b7582ab3be8"),
    "211": ("public/image/standchara/standchara22.swf", "dae22e741dad83b5598a2740030ae56c25cbd802f40fe42ebcf123be6eeef5f1"),
    "221": ("public/image/standchara/standchara23.swf", "c43c7ec738ec6917ed98d1c4bdc2c86b4270e8b69cc44aae74283555cc22783c"),
    "231": ("public/image/standchara/standchara24.swf", "c79e4df7c30fe8993b76bb56fdeebe07952874b21fdd34897cabe9a4075e6fc9"),
    "241": ("public/image/standchara/standchara25.swf", "3d4ee99f3b342b5412c99df631707699529529f904a9cddfdf8535cef55f2a78"),
    "251": ("public/image/standchara/standchara26.swf", "7c075f07820386289c07e919b31fc34bcd6bdf05931f2bb5de9837c485ed47a2"),
    "261": ("public/image/standchara/standchara27.swf", "dbfa17fb4ad47dd79369b3fff471bd4a074a4cb48489cf77a1e9ba3371e61e8c"),
    "271": ("public/image/standchara/standchara28.swf", "d19f96fc6b1e679893b761abe5c8079573585a3bc3c568e6ed6407a74a0320b8"),
    "281": ("public/image/standchara/standchara29.swf", "5837ce7a9dfd7cf592807558aee6701fc872099a5a1e21242dec2189538a93f6"),
    "291": ("public/image/standchara/kvgaleibb.swf", "a61953b836530f4666fef114833831b42c34b91869605e5a8bb6ce25870b3ac5"),
    "301": ("public/image/standchara/standchara31.swf", "3bb0c09b84287477ffeb7904a2ce97523ae5baeb6292e9a4b9aa7abb03400356"),
    "311": ("public/image/standchara/standchara32.swf", "ce2a6d20eec3f037798c256fe3d2c3f8a54b2acc198013a17773739ed7585517"),
    "321": ("public/image/standchara/standchara33.swf", "ec7fd296d5e7dfff3479a5fce211d1588953cbd0f034ec3ec51f2829438d67d2"),
    "331": ("public/image/standchara/standchara34.swf", "962291264dedd875775701da268d22f2cd405bdc54166d6b864978f263d16f96"),
    "341": ("public/image/standchara/standchara35.swf", "267b0d8b5d6b04bade39483a383dbe2818ae6bbb758e05d251358bb538dfbc92"),
    "351": ("public/image/standchara/standchara36.swf", "f8e011c0ef5a35d42121bd3a88783cc8a51e0bd869b11241988f2b0a160925fe"),
    "361": ("public/image/standchara/standchara37.swf", "9812ae4602fa0bface995eab9ecbd0b0b4cf26f96e1b9b1a5a9c075d9920cb03"),
    "371": ("public/image/standchara/standchara38.swf", "4c3684462aa1de57fd40065dd0e4e41e0884cf3e5e1aa5d3d319b9db6f17775a"),
    "381": ("public/image/standchara/standchara39.swf", "9f5395c2433d623cb2b51bc2fbf94bc8c9e8847de50722c631fc7e1a7159ad53"),
    "391": ("public/image/standchara/standchara40.swf", "7b4e2da4f1366c66837be5e7c5c08b574a1f33689bfea1774a0f134f247ca4b5"),
    "411": ("public/image/standchara/standchara42.swf", "22b08c454d5e2d1a50204f777fa5a3795e7e7f15d4cc1b0e4229ff9aa25aaf9f"),
    "421": ("public/image/standchara/standchara43.swf", "5ec5c7bff7a4c939042d2329484dc59aee953da5b49a18b63bfd36f14bb6e42b"),
    "431": ("public/image/standchara/standchara44.swf", "ee77d9e32f17bb9085b2af5cd57aa108b57419f3e03771e8ca5914ad784d1bd0"),
    "441": ("public/image/standchara/standchara45.swf", "afc1469d208b96224862f66d5eba3de26a25fa3783ee921fc7e88afc4b0750fe"),
    "461": ("public/image/standchara/standchara47.swf", "a756726849d913f9ab63963051f4aaf050b745f7f7d7de3330222db5f6cb8904"),
    "481": ("public/image/standchara/standchara49.swf", "f83c2e489030d767f2be451bb914666dd7041492b4466c9588f9fda15a434d45"),
    "491": ("public/image/standchara/standchara50.swf", "3aafa60031ecff6f68e9eb1f13aebdef5cd7d1883b03bc154dcceb07713fd56a"),
    "501": ("public/image/standchara/standchara51.swf", "e43f0977559c2d1ea706a7943b274a9cefa8dcedc5c888e5695bf9e52ca3c60b"),
    "511": ("public/image/standchara/standchara52.swf", "4d3e4df1aa1e57bfa746538c0bad570b2bb00b45ceec5e9fa15813ce05b4f5a5"),
    "521": ("public/image/standchara/standchara53.swf", "2c8e1394ae6ef0dcd364bd7f72f0ec93d1220a13cb90c07f3cc1df9685d9938c"),
    "531": ("public/image/standchara/standchara54.swf", "9fe06cf4a39f65a67c03ed81cbea397e2273c1054481792a3ff157a3a58c2b55"),
    "541": ("public/image/standchara/standchara55.swf", "9eb5c86a237a0a002df5d7aa12e7c00f8db194f6bf6f3fd64b8a9d703e029063"),
    "551": ("public/image/standchara/standchara56.swf", "7528640364a2ee096978b1a8c539784af536d7b0e304007b0ac8cd530e559e80"),
    "561": ("public/image/standchara/standchara57.swf", "c76a5b1673eee0c192b8076b032e34ff5eb988281bf44f45ce693e7344e989a1"),
    "571": ("public/image/standchara/standchara58.swf", "75aeb194e3b94384efe6fdbda90817784c9180bb50c81548634ccc6a3a6a3dd4"),
    "581": ("public/image/standchara/standchara59.swf", "83f83cb0526d9fd8aa9caf2bc72babff0875b60e626c9749ebe0b5438c95803d"),
    "591": ("public/image/standchara/standchara60.swf", "4effb76023157f4ca5dbb1b330033430caef0e63fe84d11c280dc9190e493682"),
    "601": ("public/image/standchara/standchara61.swf", "c477bfd32bf6c0c33189641138e6128801f3e78de07dcbae0d1b29c211b2cd91"),
    "611": ("public/image/standchara/standchara62.swf", "4a8d744aa3ba8feb84860aabe799479c16e06cfee81e55de9112ceb1b3a15a7c"),
    "621": ("public/image/standchara/standchara63.swf", "42b8eb7d0b639fc34fe2c3f7e860310baa256d5b57ac7a42c04df31e97542641"),
    "641": ("public/image/standchara/standchara65.swf", "e838253518e496ac6fbfaa595ec3563513490dd6c634dc67d624df089fe20dc0"),
    "651": ("public/image/standchara/standchara66.swf", "bdfcf1c367521d8250ce62eda5bccd5a12eaf721fbe230d7b7b36654da931900"),
    "661": ("public/image/standchara/standchara67.swf", "146a15ea0daa3301c2559e4a94ce1b82250bee211aeb318f00078fa4f71f53aa"),
    "671": ("public/image/standchara/standchara68.swf", "c0e4d82f5bddf395a8fa4dd5d97ec896b63c3995f94e0c691b98bb47047c0ec7"),
    "681": ("public/image/standchara/standchara69.swf", "43882270053cc2257f0fe46a0ba3994dc1417affc0cff12430596f6da7f5351e"),
    "691": ("public/image/standchara/standchara70.swf", "ec128707ab1096d0fa676368b6a71e1add1a58b26142b53ba798ee932facdb74"),
    "711": ("public/image/standchara/standchara72.swf", "04d46d7595b0faeaf7d60fdd6acb1594df1803f836e4709c8825c8824e72391c"),
    "721": ("public/image/standchara/standchara73.swf", "d4bea7baa29256d465ab19e9531c3a35aaa3c16a745a1bb2fccbd1c5480da44c"),
    "731": ("public/image/standchara/standchara74.swf", "bb0674c9692fb73cfa3cad39ad5098dfcfd9ab172f27254f8ebca3285338dc36"),
    "741": ("public/image/standchara/standchara75.swf", "ea4080284c5808a08ffb68aa7d71d898e4c3be10193309c255b641090f5d3ae2"),
    "751": ("public/image/standchara/standchara76.swf", "0cdd69197721a8c4243c576da2f6175aabd3d333bfdd9f703716623f2739b096"),
    "761": ("public/image/standchara/standchara77.swf", "03cb36ef015a3a72b6cd3bb382c87074512926b645dd34ca7d92434db667d4df"),
}
SHADOWLESS_STANDS = {"20020", "20011", "30010", "30011", "30012"}  # Their original shadow shapes are wholly transparent.
RESULT_STANDS = {
    "standchara01_res0": "cb6a0fa9fb28c6d574bf58bae14150722452679ba699fdada645a9e1f29362a8",
    "standchara03_res0": "5b4bbc0ee5e02e05f8462d7664359bc8b523cd7bd1f6e9f15092bbb4056fb02d",
    "standchara10_res0": "78bd859eb92c690fee0cdbf973e637269d1a4f157e18e99c878e83fd5f62c99a",
    "standchara41_res0": "c5467cd50eaad845f482d5bd9336a42829fab233d7f737bea99bc2c2e46222df",
    "standchara46_res0": "274faca8ea7e0dd5833990641060e97cf9aa733a18a0a1e600db6f7f90bcc09c",
    "standchara48_res0": "666c7efc360847e01e1ae3bdfb08ab93521e03cb418aad4de88e3af153a1e44c",
}
# StandChara's transform handlers: "<standImage>ch" for a transformed character, CAT_STANDIMAGE for the cat state.
TRANSFORM_STANDS = {
    "standchara17nch": "a564b20a87ba4f439e71d200aa187dbae9a0594eb07a1d8b1f96a27e3a612374",
    "standchara20ch": "7df0d264a5e9d8c31fed52250149e9ee17f3783007e68eb4e40a565e0c8aef3a",
    "standchara27ch": "d69d3a3ae997b00da1456910fc32ce78bba4df967f4cd6d8b77cb658379f3002",
    "standchara34ch": "7bd6431f311abcba21190c7b5a3ed6f7f9ffc325790f7a5e61876eff4a6a8314",
    "standchara41ch": "ded8abac6d03e3c27cb10a7a105c64cae8f1f597f06cec89e2bd1f0d121ab9f1",
    "standchara64ch": "cf4ea175371b245509fe54efddb81e868e4d2e8715012fa6518c1df248b5901b",
    "standmon099_00ch": "27a6e326731370aa19c4d1769b36db9633ccca57a6b53f5e13df6a741d01753f",
    "standchara01cat": "72257f383da96c7a3c6414a648f3ae1e5995d3a8aa984d2d60314f4de5d74db4",
}
FRAME = ("data/image/game/acframe.swf", "180d95f8ef1455a59c284dbe4a125ab4c1a2ad9e1eeb4e65e0a863d979663bd9")
CONTROLS = ("data/image/cardaction.swf", "6a4fe69814a98332b45cb3860f288027483b269ca69922ab575022e311a4e220")
DICE_MODEL = ("public/image/dice.dae", "c2d6b5e9544be41661d677fc189584d4f65aba1be1bf6618c49ed2d43fb71240")
DICE_TEXTURES = {
    "attack": ("public/image/tex/dice.png", "223b9af344df9d802f32e3a10c63e9e07008d0cf551a22c699ca1c7ab5582439"),
    "defense": ("public/image/tex/dice_red.png", "159b5a44fb7ca3c5151a020fa05a8dab189994bca8f9e45639ada2e5db60c57e"),
    "attackSpecial": ("public/image/tex/dice_c.png", "a3473f86b6eb16fcd9fcf662024db9d29a478128c891f4cf929dc532d5041db0"),
    "defenseSpecial": ("public/image/tex/dice_f.png", "8192e6b832e1dfc733d74420dac5feb1135e379a3688625af09fb58e70d8211b"),
}
DICE_RESULT = {
    "attack": ("data/image/dice_atk.swf", "75fe841271bdee34bfe86817c12d56ca6b7e22bd69c99dca4bf4421dfbbbc73f"),
    "defense": ("data/image/dice_def.swf", "7c96801ff3e9a51d93bef2c7667a1f0c5440a4837a92f469ef9c6da0fea4ef20"),
}
DAMAGE_LABEL = ("data/image/game/text_damage.swf", "2e167ac663df760cdfd2ee7022be0e4ff6b9fbfad32e5c2b09aac0d4f711fcfa")
PASSIVE_BAR = ("data/image/game/skill_passive.swf", "7e2d7bbbdd60aa1b5156d45eec7f11bf668805f7705951b13d659814f987a2f7")
# ffdec.jar in the published ffdec_26.6.0.zip release.
FFDEC_SHA256 = "3f1b1993a8ab34d4910192931236074d2c69db23e23d69cd16848c851b1995c3"
VALUES = {
    "1": ("data/image/game/acswd.swf", "5ff0efceca5172942e75086d7e9afe8fadc93f1e8c6737cfe8c2c4c17fcc558a"),
    "2": ("data/image/game/acbow.swf", "e1067ace938650908ed1928d25b1f221c822570a077f8fd2bf28e2e3df1a6f1c"),
    "3": ("data/image/game/acdef.swf", "781c11f438fce6cda971ce20a304dff87039d5a8fe412da37a7210a84620d8f1"),
    "4": ("data/image/game/acmove.swf", "932720486c28fca32cec2cc75c17f96c40e2de89b10b24296353c532d54674a3"),
    "5": ("data/image/game/acstar.swf", "7a4ee5ce1752ab436e6e46c17528d6b8ec240c991c2ccb57e49b619e99fa2a89"),
    "6": ("data/image/game/acchance.swf", "c89edb994cac01fe12748e607cf8d220506fdded5ace01ab3e89183eb3a904d7"),
}
EVENTS = {
    # The same Chance movie serves the stock upper values 1–5.
    "card_ev_000.swf": ("public/image/card_event/card_ev_000.swf", "349927f4d53b095081adb2f96f5175d224e9c2081262bd47daeacfaea08053a4"),
    # Stock event fillers for the original fresh role: sword 1, gun 1 and defense 1.
    "card_ev_100.swf": ("public/image/card_event/card_ev_100.swf", "bdf74d43abfbba00b4d1484a97591c5eac862dbe86bbbc369f97e645bec6e095"),
    "card_ev_110.swf": ("public/image/card_event/card_ev_110.swf", "e2ad6f0981fcb4eb782432777e4cfe357a2c87aba03e32c74110b650e3d9a66a"),
    "card_ev_130.swf": ("public/image/card_event/card_ev_130.swf", "45d1d30b19d0748256efd6c5599d51e8affb2f4d45a6fd20eef575c1af8d872b"),
    # Physical action card IDs 943–960 use this original Recover HP 1 face.
    "card_ev_500.swf": ("public/image/card_event/card_ev_500.swf", "f513fe9d419bd1c73ed1cf13cba7ef3dbdb6dcff6072e27e2514fde225b39a65"),
}
EVENT_ATLAS_FRAMES = {"card_ev_000.swf": 10}
CARD_VIEW = (-28, -43, 56, 86)
LARGE_CARD_VIEW = (-86, -121, 172, 242)
MARKS = ("on_atk", "on_bow", "on_def", "on_mov", "on_str", "on_mov_u")
REQUIREMENT_ICONS = {
    "mov": ("data/image/icon_card_mov.swf", "772faa91053b701a935068502d6e64e93ac4c8c4ecf14e5db44704d1a7debd2d"),
    "swd": ("data/image/icon_card_swd.swf", "9c6398341c958d5c919f64bdd034d12df664c48b7bcf229984f6e36bd7c6238b"),
    "gun": ("data/image/icon_card_gun.swf", "b05621c16b373cd8b5e4fdfa2908ae14131d99ba5e4f84b271dffba675705e02"),
    "str": ("data/image/icon_card_str.swf", "83323d2d1a777f50eefcb820f1a31d0f2c498791ad11fb7ff6c2233f380d22ad"),
    "shd": ("data/image/icon_card_shd.swf", "a37045d0f72bf06a9d6ee98977e9c8d700a1fab2d66695203e34deb3b796227e"),
    "wld": ("data/image/icon_card_wld.swf", "64e803fec9163ccd3b2fa375c6ebc6161b8e8c2f9eb2af0c41ea766f873fd9f4"),
    "wld3": ("data/image/icon_card_wld3.swf", "efefbc3c5adbbd89cd34d1c36930d499788a3e77bdc698024b663278caec0dd3"),
}


def render(movie, placements, bounds, *, skip=()):
    x, y, w, h = bounds
    markup = movie.placements(placements, skip=skip)
    viewport = " ".join(str(value * 20) for value in bounds)
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'width="{w}" height="{h}" viewBox="{viewport}">{markup}</svg>'
    )
    return rasterize_svg(svg.encode(), w, h)


def positive(image):
    if not image.getbbox():
        raise ValueError("An authored battle artwork layer was unexpectedly empty")
    return image


def requirement_chips(open_movie, save):
    width, height, columns, frame_count = 19, 11, 10, 30
    offset = (0, -11)
    rows_per_icon = frame_count // columns
    sheet = Image.new("RGBA", (width * columns, height * rows_per_icon * len(REQUIREMENT_ICONS)))
    sources = {}
    for index, (name, pin) in enumerate(REQUIREMENT_ICONS.items()):
        movie = open_movie(pin)
        (root,) = movie.frame(movie.movie, 1)
        if root["matrix"] != "t0,0":
            raise ValueError(f"Unexpected condition chip anchor: {name}")
        row = index * rows_per_icon
        sprite = movie.symbols[root["idref"]]
        for frame in range(frame_count):
            chip = positive(render(movie, movie.frame(sprite, frame + 1), (*offset, width, height)))
            sheet.paste(chip, (width * (frame % columns), height * (row + frame // columns)))
        sources[name] = {"file": pin[0], "sha256": pin[1], "row": row}
    file = save("condition-chips.png", sheet, None, sources=sources, sourceFrames=frame_count)
    return {"file": file, "width": width, "height": height, "columns": columns,
            "sources": sources, "origin": [64, 52], "offset": list(offset), "stepX": 20, "stepY": 30}


def character_front_turn(assets, save):
    pin = CHARACTER_OVERLAYS["normal"]
    source = checked_source(assets, pin)
    source_bitmap = 114
    # The normal overlay's turn button uses this same transparent JPEG for
    # over/down. Sprite 116 holds its authored alpha ramp at frame 16.
    (record,) = [(code, payload) for code, payload in tags(source)
                 if code == 35 and unpack_from("<H", payload)[0] == source_bitmap]
    image = bitmap(source, *record)
    if image.size != (88, 48):
        raise ValueError("Unexpected original character turn cue dimensions")
    file = save("chara-front-turn.png", image, pin, sourceBitmap=source_bitmap,
                sourceShape=115, sourceSprite=116, sourceButton=118, sourceDepth=50)
    return {
        "file": file, "x": 48, "y": 104, "width": 87.95, "height": 47.95,
        "pixelWidth": image.width, "pixelHeight": image.height, "hit": [1, 1, 166, 238],
        "state": ["over", "down"], "framesPerSecond": QUEST_STAGE_FRAME_RATE,
        "alphaSteps256": [0, 17, 34, 51, 68, 85, 102, 119, 137, 154, 171, 188, 205, 222, 239, 256],
        "holdLast": True,
    }


def passive_character_reverse(movie, root, art):
    instances = {item.get("name"): item for item in root}

    def place_at(child, parent):
        sx, skew_x, skew_y, sy, x, y = matrix(parent["matrix"])
        child_sx, child_skew_x, child_skew_y, child_sy, child_x, child_y = matrix(child["matrix"])
        if (sx, skew_x, skew_y, sy) != (1, 0, 0, 1) or (child_sx, child_skew_x, child_skew_y, child_sy) != (1, 0, 0, 1):
            raise ValueError("Unexpected transform in character passive reverse")
        return dict(child, matrix=f"t{x + child_x},{y + child_y}")

    def button_records(placement):
        symbol = movie.symbols[placement["idref"]]
        if kind(symbol) != "DefineButton2":
            raise ValueError("Expected an original character passive button")
        return {state: place_at(item.attrib, placement) for item in symbol if kind(item) == "buttonRecord"
                for state in item.attrib["states"].split(",")}

    def hit(placement):
        _, _, _, _, x, y = matrix(placement["matrix"])
        width, height = map(int, movie.symbols[placement["idref"]].attrib["bounds"].split("x"))
        return {"x": x / 20, "y": y / 20, "width": width / 20, "height": height / 20}

    def mode_switch(name, instance):
        placement = instances[instance]
        records = button_records(placement)
        provenance = {"sourceInstance": instance, "sourceButton": int(placement["idref"])}
        up = art(f"passive-switch-{name}-up", [records["up"]], 1,
                 sourceShape=int(records["up"]["idref"]), sourceStates=["up"], **provenance)
        over = art(f"passive-switch-{name}-over", [records["over"]], 1,
                   sourceShape=int(records["over"]["idref"]), sourceStates=["over", "down"], **provenance)
        if records["over"] != records["down"]:
            raise ValueError("Original passive switch has distinct mouse down artwork")
        return {"up": up, "over": over, "down": over, "hit": hit(records["hitTest"])}

    plate_placement = instances["base_passive"]
    plate = art("passive-plate", [plate_placement], 1, sourceInstance="base_passive",
                sourceSprite=int(plate_placement["idref"]))

    row = instances["skill_p0"]
    row_sprite = movie.symbols[row["idref"]]
    up_shape, row_button = (place_at(item, row) for item in movie.frame(row_sprite, 1))
    (selected_shape,) = (place_at(item, row) for item in movie.frame(row_sprite, 2))
    records = button_records(row_button)
    if records["over"] != records["down"]:
        raise ValueError("Original passive row has distinct mouse down artwork")
    provenance = {"sourceInstance": "skill_p0", "sourceSprite": int(row["idref"])}
    up = art("passive-row-up", [up_shape], 1, sourceShape=int(up_shape["idref"]), **provenance)
    over = art("passive-row-over", [up_shape, records["over"]], 1, sourceButton=int(row_button["idref"]),
               sourceShape=int(records["over"]["idref"]), sourceStates=["over", "down"], **provenance)
    selected = art("passive-row-selected", [selected_shape], 2,
                   sourceShape=int(selected_shape["idref"]), **provenance)
    row_placements = [instances[f"skill_p{i}"] for i in range(4)]
    if any(item["idref"] != row["idref"] or item["matrix"] != f"t100,{480 + i * 600}"
           for i, item in enumerate(row_placements)):
        raise ValueError("Unexpected original passive row positions")
    return {
        "plate": plate,
        "switches": {"feat": mode_switch("feat", "tab_skill_a"), "passive": mode_switch("passive", "tab_skill_b")},
        "tab": {"up": up, "over": over, "down": over, "selected": selected,
                "hit": hit(records["hitTest"]), "stepY": 30},
    }


def character_reverse(open_movie, save, assets):
    movie = open_movie(CHARACTER_FRAME)
    bounds = (0, 0, 168, 240)
    root = movie.frame(movie.movie, 1)
    tab = next(item for item in root if item.get("name") == "tab0")
    frames = [movie.frame(movie.symbols[tab["idref"]], number) for number in (1, 2)]

    def art(name, placements, frame, **provenance):
        image = positive(render(movie, placements, bounds))
        x, y, right, bottom = image.getbbox()
        return {"file": save(f"chara-reverse-{name}.png", image.crop((x, y, right, bottom)), CHARACTER_FRAME,
                             sourceFrame=frame, **provenance),
                "x": x, "y": y, "width": right - x, "height": bottom - y}

    def icon(name, frame):
        placement = next(item for item in frames[0] if item.get("name") == name)
        _, _, _, _, x, y = matrix(placement["matrix"])
        positioned = []
        for item in movie.frame(movie.symbols[placement["idref"]], frame):
            sx, skew_x, skew_y, sy, child_x, child_y = matrix(item["matrix"])
            if (sx, skew_x, skew_y, sy) != (1, 0, 0, 1):
                raise ValueError("Unexpected transform in character feat icon")
            positioned.append(dict(item, matrix=f"t{x + child_x},{y + child_y}"))
        return art(f"{name}-{frame}", positioned, frame)

    return {
        "plate": art("plate", [item for item in root if not item.get("name")], 1),
        "tab": {
            "up": art("tab-up", [item for item in frames[0] if item["idref"] != "24" and not item.get("name")], 1),
            "selected": art("tab-selected", [item for item in frames[1] if not item.get("name")], 2),
            "phases": {kind: icon("icon_phase", number) for number, kind in enumerate(("atk", "deff", "mov"), 1)},
            "ranges": {key: [icon(f"icon_range{n}", frame) for frame in (1, 2)]
                       for n, key in enumerate(("近", "中", "遠"))},
        },
        "passive": passive_character_reverse(movie, root, art),
        "requirementChips": requirement_chips(open_movie, save),
        "frontTurn": character_front_turn(assets, save),
    }


def passive_bar_art(open_movie, save):
    movie = open_movie(PASSIVE_BAR)
    (instance,) = movie.frame(movie.movie, 1)
    if instance.get("name") != "passive" or matrix(instance["matrix"]) != matrix(""):
        raise ValueError("Unexpected original passive bar registration")
    # Flex swfdump emits a class name for this placement instead of the sprite ID.
    (classes,) = (node for node in movie.movie if kind(node) == "SymbolClass")
    sprite_id = next(node.attrib["idref"] for node in classes if node.get("className") == instance["idref"])
    sprite = movie.symbols[sprite_id]
    labels = [node.attrib["label"] for node in sprite if kind(node) == "FrameLabel"]
    frames = list(timeline(sprite))
    if kind(sprite) != "DefineSprite" or labels != ["dis", "en"] or len(frames) != len(labels):
        raise ValueError("Unexpected original passive bar timeline")

    result = {}
    for frame, state in enumerate(("off", "on"), 1):
        placements = frames[frame - 1]
        (shape,) = (movie.symbols[item["idref"]] for item in placements)
        image = positive(render(movie, placements, (0, 0, 128, 16)))
        x, y, right, bottom = image.getbbox()
        file = save(f"passive-bar-{state}.png", image.crop((x, y, right, bottom)), PASSIVE_BAR,
                    sourceInstance="passive", sourceSprite=int(sprite_id), sourceShape=int(shape.attrib["id"]),
                    sourceFrame=frame, sourceLabel=labels[frame - 1])
        result[state] = {"file": file, "x": x, "y": y, "width": right - x, "height": bottom - y}
    return result


def atlas(frames, bounds, *, columns=4, allow_empty=False):
    _, _, w, h = bounds
    sprite = Image.new("RGBA", (columns * w, ((len(frames) + columns - 1) // columns) * h))
    for i, frame in enumerate(frames):
        sprite.paste(frame if allow_empty else positive(frame), (i % columns * w, i // columns * h))
    return sprite, columns


def action_bow_mark(args, save):
    from extract_onboarding_tutorial_battle_hold_art import bits, encode_matrix
    from extract_quest_feat_art import render_frames, tag_bytes

    pin = VALUES["2"]
    source = checked_source(args.assets, pin)
    _, _, card_width, card_height = CARD_VIEW
    # Render the ordinary line and the intact masked shine side by side.
    width, height = 40 * card_width, 20 * card_height
    bit_count = max(width, height).bit_length() + 1
    stage = bits([(bit_count, 5), (0, bit_count), (width, bit_count), (0, bit_count), (height, bit_count)])

    def place(symbol, depth, x, y):
        translation = encode_matrix(((65536, 65536), (0, 0), (x, y)))
        return tag_bytes(26, pack("<BHH", 0x06, depth, symbol) + translation)

    definitions = b"".join(tag_bytes(tag, data) for tag, data in tags(source)
                           if tag in (2, 6, 20, 22, 32, 35, 36, 39, 46, 83, 84))
    left, top, _, _ = CARD_VIEW
    x, y = -20 * left, -20 * top
    right = x + 20 * card_width
    # #8 originates at (-526,-827). Display the intact on_bow #14 above
    # its opaque mask #3, whose zero red channel measures white shine coverage.
    actors = place(8, 1, x - 526, y - 827) + place(3, 2, right, y) + place(14, 3, right, y)
    frame_count = 31
    content = stage + pack("<HH", 24 * 256, frame_count) + definitions + actors + tag_bytes(1, b"") * frame_count
    content += tag_bytes(0, b"")
    with TemporaryDirectory(prefix="unlight-action-bow-") as temporary:
        scratch = Path(temporary)
        movie = scratch / "action-bow-mark.swf"
        movie.write_bytes(b"FWS" + bytes([9]) + pack("<I", len(content) + 8) + content)
        frames_dir = scratch / "frames"
        render_frames(args.ffdec, movie, frames_dir, heap_mib=32)
        lanes = []
        for lane, (name, symbol, count, box) in enumerate((
            ("line", 8, 31, (1, 1, 53, 4)),
            ("shine", 13, 28, (2, 6, 52, 3)),
        )):
            # #13's authored f29 jumps to f1. #8 uses its natural 31f loop.
            left, top, w, h = box
            offset = card_width * lane
            frames = []
            for number in range(1, count + 1):
                with Image.open(frames_dir / f"{number + lane}.png") as image:
                    if image.size != (2 * card_width, card_height):
                        raise ValueError("Unexpected original bow mark viewport")
                    frame = image.convert("RGBA").crop((offset + left, top, offset + left + w, top + h))
                if lane:
                    # Flash adds white before interpolating opacity. White
                    # alpha over the opaque card reproduces that blend.
                    coverage = frame.getchannel("R")
                    frame = Image.new("RGBA", frame.size, (255, 255, 255))
                    frame.putalpha(coverage)
                frames.append(frame)
            sheet, columns = atlas(frames, box, columns=8, allow_empty=True)
            evidence = {"sourceBlendMode": 8, "sourceOpacityReferenceShape": 3} if lane else {}
            file = save(f"action-bow-mark-{name}.png", sheet, pin, sourceInstance="on_bow",
                        sourceOuterSprite=14, sourceSprite=symbol, sourceFrames=count, sourceBox=list(box),
                        renderer="JPEXS FFDec 26.6.0", rendererSha256=FFDEC_SHA256, **evidence)
            lanes.append(dict(file=file, x=left, y=top, width=w, height=h, columns=columns, frameCount=count,
                              delayFrames=1, reducedFrame=7, blend="normal"))
    return dict(framesPerSecond=QUEST_STAGE_FRAME_RATE, layers=lanes)


def card_controls(movie, save):
    root = {placement["name"]: placement for placement in movie.frame(movie.movie, 1)}

    def extract(name, placement, x, y, **details):
        shape = movie.symbols[placement["idref"]]
        fills = [node for node in shape if kind(node) == "fillstyle"]
        if kind(shape) != "DefineShape" or len(fills) != 1 or fills[0].get("type") != "67":
            raise ValueError(f"Unexpected original card control shape: {name}")
        bitmap_id = fills[0].attrib["idref"]
        image = bitmap(movie.source, *movie.bitmaps[bitmap_id])
        # The drawing clips the bitmap to the authored rectangle, one twip shy of its pixel dimensions.
        actual_bounds = f"{image.width * 20 - 1}x{image.height * 20 - 1}"
        if shape.get("bounds") != actual_bounds:
            raise ValueError(f"Unexpected original card control bounds: {name}")
        file = save(f"control-{name}.png", image, CONTROLS, sourceShape=int(shape.attrib["id"]),
                    sourceBitmap=int(bitmap_id), **details)
        return {"file": file, "x": x, "y": y, "width": image.width, "height": image.height}

    button = movie.symbols[root["rotate"]["idref"]]
    if kind(button) != "DefineButton2" or matrix(root["rotate"]["matrix"]) != matrix(""):
        raise ValueError("Unexpected original rotate button placement")
    rotate = {}
    for record in button:
        if kind(record) != "buttonRecord":
            continue
        states = record.attrib["states"].split(",")
        x, y = matrix(record.attrib["matrix"])[4:]
        layer = extract(f"rotate-{states[-1]}", record.attrib, x / 20, y / 20,
                        sourceInstance="rotate", sourceStates=states)
        for state in states:
            rotate["hit" if state == "hitTest" else state] = layer
    if rotate.keys() != {"up", "over", "down", "hit"}:
        raise ValueError("Missing original rotate button states")

    arrow = root["arrow"]
    (shape,) = movie.frame(movie.symbols[arrow["idref"]], 1)
    x = matrix(arrow["matrix"])[4] / 20
    return {"rotate": rotate, "arrow": extract("arrow", shape, x, -40, sourceInstance="arrow", sourceFrame=1)}


def dice_mesh(path):
    ns = {"d": "http://www.collada.org/2005/11/COLLADASchema"}
    root = ElementTree.parse(path)
    mesh = root.find("d:library_geometries/d:geometry/d:mesh", ns)
    faces = mesh.find("d:triangles", ns)
    if root.findtext("d:asset/d:up_axis", namespaces=ns) != "Z_UP" or faces.attrib["material"] != "_Default":
        raise ValueError("Unexpected original dice coordinate system or material")
    inputs = {node.attrib["semantic"]: (node.attrib["source"][1:], int(node.attrib["offset"]))
              for node in faces.findall("d:input", ns)}
    if set(inputs) != {"VERTEX", "NORMAL", "TEXCOORD"} or {index for _, index in inputs.values()} != {0, 1, 2}:
        raise ValueError("Unexpected original dice triangle attributes")
    vertices = mesh.find("d:vertices/d:input[@semantic='POSITION']", ns)
    if mesh.find("d:vertices", ns).attrib["id"] != inputs["VERTEX"][0]:
        raise ValueError("Unexpected original dice vertex reference")

    def read_source(id):
        value = mesh.find(f"d:source[@id='{id}']", ns)
        array = value.find("d:float_array", ns)
        positions = tuple(map(float, array.text.split()))
        accessor = value.find("d:technique_common/d:accessor", ns)
        if (accessor.attrib["source"] != f'#{array.attrib["id"]}' or accessor.attrib["stride"] != "3"
                or len(positions) != int(array.attrib["count"]) or len(positions) % 3):
            raise ValueError("Unexpected original dice vertex stride")
        return list(zip(positions[::3], positions[1::3], positions[2::3], strict=True))

    vertices = read_source(vertices.attrib["source"][1:])
    texture_coords = read_source(inputs["TEXCOORD"][0])
    indices = list(map(int, faces.findtext("d:p", namespaces=ns).split()))
    if len(indices) != int(faces.attrib["count"]) * 9:
        raise ValueError("Invalid original dice triangle count")
    pairs = {}
    positions, uv, triangles = [], [], []
    for offset in range(0, len(indices), 3):
        key = (indices[offset + inputs["VERTEX"][1]], indices[offset + inputs["TEXCOORD"][1]])
        if key not in pairs:
            pairs[key] = len(pairs)
            positions.extend(vertices[key[0]])
            uv.extend(texture_coords[key[1]][:2])
        triangles.append(pairs[key])
    return {"positions": positions, "uv": uv, "indices": triangles}


def dice_result_sprite(movie):
    instance = movie.frame(movie.movie, 1)[0]
    (symbol,) = [node for group in movie.movie if kind(group) == "SymbolClass" for node in group
                 if node.get("className") == instance["idref"]]
    return instance, movie.symbols[symbol.attrib["idref"]]


def dice_success(movie, instance, sprite, role, pin, save):
    (normal,) = movie.frame(sprite, 1)
    shape = movie.symbols[normal["idref"]]
    (fill,) = [node for node in shape if kind(node) == "fillstyle"]
    if shape.get("bounds") != "1000x1000" or fill.get("matrix") != "s20.0,20.0 t0,0":
        raise ValueError("Unexpected original normal dice artwork")
    source = fill.attrib["idref"]
    image = bitmap(movie.source, *movie.bitmaps[source])
    if image.size != (50, 50):
        raise ValueError("Unexpected original normal dice bitmap size")
    x, y = matrix(instance["matrix"])[4:]
    file = save(f"dice-result-{role}.png", image, pin, sourceInstance=instance["name"],
                sourceFrame=1, sourceLabel="normal", sourceBitmap=int(source))
    return {"file": file, "x": x / 20, "y": y / 20, "width": image.width, "height": image.height}


def dice_hit(args, movie, sprite, normal, save):
    cursor = 1
    first = None
    for tag in sprite:
        if kind(tag) == "FrameLabel" and tag.get("label") == "hit":
            first = cursor
        elif kind(tag) == "ShowFrame":
            cursor += 1
    last = cursor - 1
    if first != 8 or last != 22:
        raise ValueError("Unexpected authored Hit timeline")
    sprite_id = sprite.attrib["id"]
    # The nested hit-letter sprite starts at parent frame 10 and stops on its
    # own frame 12. FFDec's static exporter wraps the child once at parent 22.
    nested, = [node for node in movie.frame(sprite, 10) if node["idref"] == "21"]
    if len(list(timeline(movie.symbols[nested["idref"]]))) != 12 or movie.frame(sprite, 21) != movie.frame(sprite, 22):
        raise ValueError("Unexpected authored Hit hold")
    last_image = 21
    with TemporaryDirectory(prefix="unlight-dice-hit-") as directory:
        check_output([
            "java", "-Djava.awt.headless=true", f"-Duser.home={directory}", "-jar", args.ffdec,
            "-onerror", "abort", "-selectid", sprite_id, "-select", f"{sprite_id}:1,{first}-{last_image}",
            "-format", "sprite:png", "-export", "sprite", directory, movie.source,
        ])
        (neutral_path,) = Path(directory).glob("DefineSprite_*/1.png")
        neutral = Image.open(neutral_path).convert("RGBA")
        base = Image.open(args.output / normal["file"]).convert("RGBA")
        left, top, _, _ = neutral.getbbox()
        base_left, base_top, _, _ = base.getbbox()
        left, top = left - base_left, top - base_top
        if ImageChops.difference(neutral.crop((left, top, left + base.width, top + base.height)),
                                 base).getbbox(alpha_only=False):
            raise ValueError("Exported dice timeline is misaligned with the original bitmap")
        frames = []
        unique = {}
        for number in range(first, last + 1):
            image = Image.open(neutral_path.with_name(f"{min(number, last_image)}.png")).convert("RGBA")
            if image.size != neutral.size:
                raise ValueError("Inconsistent Hit sprite stage size")
            key = sha256(image.tobytes()).digest()
            if key not in unique:
                unique[key] = save(f"dice-result-hit-{number:02d}.png", image, DICE_RESULT["attack"],
                                   sourceSprite=int(sprite_id), sourceFrame=number, sourceLabel="hit",
                                   renderer="JPEXS FFDec 26.6.0", rendererSha256=FFDEC_SHA256)
            frames.append({"file": unique[key], "x": normal["x"] - left, "y": normal["y"] - top,
                           "width": image.width, "height": image.height, "sourceFrame": number})
    return {"framesPerSecond": 24 * 1.7, "frames": frames}


def generate(args):
    args.output.mkdir(parents=True, exist_ok=True)
    index_path = args.output / "index.json"
    partial = (args.stand or args.result_stands or args.transform_stands or args.character_reverse or args.event or args.passive_bar
               or args.action_bow_mark or args.action_frames)
    if args.action_bow_mark or not partial:
        if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
            raise ValueError("Expected ffdec.jar from the JPEXS 26.6.0 ZIP release")
    if partial:
        index = json.loads(index_path.read_text())
        if index.get("assetRevision") != REVISION:
            raise ValueError("Battle art manifest uses a different asset revision")
        provenance = index["provenance"]
    else:
        provenance = {}

    def save_bytes(filename, data, pin, **details):
        (args.output / filename).write_bytes(data)
        source = {"source": pin[0], "sourceSha256": pin[1]} if pin else {}
        provenance[filename] = {**source, "sha256": sha256(data).hexdigest(), **details}
        return filename

    def save(filename, image, pin, **details):
        return save_bytes(filename, png_bytes(positive(image)), pin, **details)

    def open_movie(pin):
        return DisplayList(checked_source(args.assets, pin), args.swfdump)

    def event_values(names):
        values = {}
        for name in names:
            pin = EVENTS[name]
            movie = open_movie(pin)
            filename = f"{Path(name).stem}.png"
            # ActionCardClip selects the upper value. EventCardValue initially hides its marks.
            if frame_count := EVENT_ATLAS_FRAMES.get(name):
                layers = list(timeline(movie.movie))
                if len(layers) != frame_count:
                    raise ValueError(f"Unexpected authored event timeline: {name}")
                picture, columns = atlas([render(movie, frame, CARD_VIEW, skip=MARKS) for frame in layers], CARD_VIEW)
                values[name] = {"file": save(filename, picture, pin, sourceFrames=frame_count),
                                "columns": columns, "frameCount": frame_count}
            else:
                first_frame = render(movie, movie.frame(movie.movie, 1), CARD_VIEW, skip=MARKS)
                values[name] = {"file": save(filename, first_frame, pin, sourceFrame=1), "frame": 1}
        return values

    if args.character_reverse:
        index["characterReverse"] = character_reverse(open_movie, save, args.assets)
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.passive_bar:
        index["passiveBar"] = passive_bar_art(open_movie, save)
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.action_bow_mark:
        index["actionValues"]["2"]["mark"] = action_bow_mark(args, save)
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.event:
        index["eventValues"].update(event_values(args.event))
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    def save_actor(id, name, movie, pin, shapes, *, reuse=None, tint=None, **details):
        # Opening portraits may extend outside the old 510px actor view.
        for view in ((-250, -560, 510, 650), (-640, -700, 1280, 900), (-640, -700, 1280, 1300)):
            layer = positive(render(movie, shapes, view))
            if tint:
                # The placement's color transform: each channel times a 8.8 fixed-point factor plus an offset.
                bands = layer.split()
                layer = Image.merge("RGBA", [
                    band.point(lambda value, m=multiply, a=add: max(0, min(255, value * m // 256 + a)))
                    for band, (multiply, add) in zip(bands[:3], tint)] + [bands[3]])
                layer = Image.composite(layer, Image.new("RGBA", layer.size), bands[3].point(lambda alpha: 255 if alpha else 0))
            x0, y0, x1, y1 = layer.getbbox()
            if x0 == 0 or y0 == 0 or x1 == view[2] or y1 == view[3]:
                continue
            data = png_bytes(layer.crop((x0, y0, x1, y1)))
            if reuse and provenance[reuse]["sha256"] == sha256(data).hexdigest():
                file = reuse
            else:
                file = save_bytes(f"stand-{id}-{name}.png", data, pin, **details)
            return {"file": file, "x": view[0] + x0, "y": view[1] + y0, "width": x1 - x0, "height": y1 - y0}
        raise ValueError(f"Original actor {id} {name} exceeds the export view")

    def actor_layers(id, pin, original=None):
        movie = open_movie(pin)
        root = {node.get("name"): node for node in movie.frame(movie.movie, 1)}
        layers = {}
        for name in ("shadow", "stand"):
            # StandCharaImage sets the stand/shadow positions and scale at runtime.
            symbol = root[name]["idref"]
            layer = movie.frame(movie.symbols[symbol], 1)
            if name == "shadow" and id in SHADOWLESS_STANDS:
                if render(movie, layer, (-640, -700, 1280, 900)).getchannel("A").getbbox():
                    raise ValueError(f"Unexpected visible shadow in actor {id}")
                continue
            reuse = original[name]["file"] if original and name in original else None
            layers[name] = save_actor(id, name, movie, pin, layer,
                                      reuse=reuse, sourceInstance=name, sourceFrame=1)
        if "stand_hate" in root:
            # StandCharaImage: a Raid boss's enraged stand takes the stand's place (same position and scale).
            hate = root["stand_hate"]
            tint = re.fullmatch(r"(\d+)r\+(\d+) (\d+)g\+(\d+) (\d+)b\+(\d+)", hate.get("cxform", ""))
            if not tint or hate["idref"] != root["stand"]["idref"]:
                raise ValueError(f"Unexpected enraged stand in actor {id}")
            tint = [int(value) for value in tint.groups()]
            layer = movie.frame(movie.symbols[hate["idref"]], 1)
            layers["hate"] = save_actor(id, "hate", movie, pin, layer, tint=list(zip(tint[::2], tint[1::2])),
                                        sourceInstance="stand_hate", sourceFrame=1, colorTransform=hate["cxform"])
        if "doll" in root:
            # StandCharaImage.setStuffedToys: the doll clip stops at frame num + 1, beside the stand.
            layers["dolls"] = [
                save_actor(id, f"doll-{count}", movie, pin, placements, sourceInstance="doll", sourceFrame=count + 1)
                if placements else None
                for count, placements in enumerate(timeline(movie.symbols[root["doll"]["idref"]]))]
        symbol = root["up"]["idref"]
        sequence = list(timeline(movie.symbols[symbol]))
        drawable = next(frame[0]["idref"] for frame in sequence if frame)
        layer = [{"idref": drawable, "matrix": "t0,0"}]
        layers["opening"] = save_actor(id, "opening", movie, pin, layer,
                                       sourceInstance="up", sourceShape=int(drawable))
        layers["opening"]["origin"] = list(matrix(root["up"]["matrix"])[4:])
        layers["opening"]["origin"] = [coordinate / 20 for coordinate in layers["opening"]["origin"]]
        layers["opening"]["frames"] = [
            [sx, sy, x / 20, y / 20] if placements else None
            for placements in sequence
            for sx, _, _, sy, x, y in [matrix(placements[0]["matrix"] if placements else "")]
        ]
        layers["opening"]["settledFrame"] = 14
        return layers

    def result_stands(originals):
        by_image = {Path(provenance[pose["stand"]["file"]]["source"]).stem: pose for pose in originals.values()}
        variants = {}
        for key, digest in RESULT_STANDS.items():
            source = f"public/image/standchara/{key}.swf"
            variants[key] = actor_layers(key, (source, digest), by_image.get(key.removesuffix("_res0")))
            variants[key].update(source=source, sourceSha256=digest)
        return variants

    def transform_stands(originals):
        by_image = {Path(provenance[pose["stand"]["file"]]["source"]).stem: pose for pose in originals.values()}
        variants = {}
        for key, digest in TRANSFORM_STANDS.items():
            source = f"public/image/standchara/{key}.swf"
            variants[key] = actor_layers(key, (source, digest), by_image.get(re.sub(r"(ch|cat)$", "", key)))
            variants[key].update(source=source, sourceSha256=digest)
        return variants

    def action_frame_art():
        frames = open_movie(FRAME)
        action_frames = {}
        # ActionCardClip's visible-value state calls onReverse (frame 1).
        for frame_no, name in enumerate(("front", "back", "back-large", "back-locked", "back-large-locked"), 1):
            view = LARGE_CARD_VIEW if name in ("back-large", "back-large-locked") else CARD_VIEW
            picture = positive(render(frames, frames.frame(frames.movie, frame_no), view))
            action_frames[name] = {"file": save(f"action-{name}.png", picture, FRAME, sourceFrame=frame_no),
                                   "width": view[2], "height": view[3]}
        return action_frames

    if args.action_frames:
        index["actionFrames"] = action_frame_art()
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.transform_stands:
        index["transformStands"] = transform_stands(index["stands"])
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.result_stands:
        index["resultStands"] = result_stands(index["stands"])
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    stands = {id: actor_layers(id, STANDS[id]) for id in args.stand or STANDS}
    if args.stand:
        index["stands"].update(stands)
        index["stands"].update({alias: index["stands"][original] for alias, original in STAND_ALIASES.items()})
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return
    stands.update({alias: stands[original] for alias, original in STAND_ALIASES.items()})

    action_frames = action_frame_art()
    values = {}
    for type_id, pin in VALUES.items():
        movie = open_movie(pin)
        images = [render(movie, frame, CARD_VIEW, skip=MARKS) for frame in timeline(movie.movie)]
        picture, columns = atlas(images, CARD_VIEW)
        values[type_id] = {"file": save(f"value-{type_id}.png", picture, pin, sourceFrames=len(images)),
                           "columns": columns, "frameCount": len(images)}
    values["2"]["mark"] = action_bow_mark(args, save)

    events = event_values(EVENTS)
    controls = card_controls(open_movie(CONTROLS), save)
    dice_result = {}
    for role, pin in DICE_RESULT.items():
        movie = open_movie(pin)
        instance, sprite = dice_result_sprite(movie)
        normal = dice_success(movie, instance, sprite, role, pin, save)
        dice_result[role] = {"normal": normal}
        if role == "attack":
            dice_result[role]["hit"] = dice_hit(args, movie, sprite, normal, save)
    dice_roll = {
        "mesh": dice_mesh(checked_source(args.assets, DICE_MODEL)),
        "source": DICE_MODEL[0], "sourceSha256": DICE_MODEL[1],
        "textures": {role: save_bytes(f"dice-roll-{role.lower()}.png", checked_source(args.assets, pin).read_bytes(), pin)
                     for role, pin in DICE_TEXTURES.items()},
    }
    movie = open_movie(DAMAGE_LABEL)
    damage_label = render(movie, movie.frame(movie.movie, 1), (0, 0, 48, 26))
    damage = {"label": {"file": save("dice-damage-label.png", damage_label, DAMAGE_LABEL, sourceFrame=1),
                        "x": 0, "y": 0, "width": 48, "height": 26}}
    index = {"assetRevision": REVISION, "assetRepository": "https://github.com/ni-light/Unlight-Images",
             "assetLicense": "CC-BY-ND-4.0", "stands": stands, "resultStands": result_stands(stands),
             "transformStands": transform_stands(stands),
             "actionFrames": action_frames,
             "actionValues": values, "eventValues": events, "actionControls": controls,
             "characterReverse": character_reverse(open_movie, save, args.assets),
             "passiveBar": passive_bar_art(open_movie, save),
             "exchange": {"diceResult": dice_result, "diceRoll": dice_roll, "damage": damage},
             "provenance": provenance}
    (args.output / "index.json").write_text(json.dumps(index, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--swfdump", type=Path, required=True)
    parser.add_argument("--ffdec", type=Path, help="ffdec.jar from the JPEXS 26.6.0 ZIP release")
    partial = parser.add_mutually_exclusive_group()
    partial.add_argument("--stand", action="append", choices=STANDS,
                         help="refresh only this actor in an existing output (repeatable)")
    partial.add_argument("--result-stands", action="store_true",
                         help="refresh the six authored result-portrait variants in an existing output")
    partial.add_argument("--transform-stands", action="store_true",
                         help="refresh the transformed and cat stands in an existing output")
    partial.add_argument("--character-reverse", action="store_true",
                         help="refresh the authored character reverse art in an existing output")
    partial.add_argument("--passive-bar", action="store_true",
                         help="refresh the authored battlefield passive bar in an existing output")
    partial.add_argument("--action-bow-mark", action="store_true",
                         help="refresh the authored active gun mark in an existing output")
    partial.add_argument("--action-frames", action="store_true",
                         help="refresh only the action card front and back frames")
    partial.add_argument("--event", action="append", choices=EVENTS,
                         help="refresh only this event card face in an existing output (repeatable)")
    args = parser.parse_args()
    if args.ffdec is None and (args.action_bow_mark or not (
            args.stand or args.result_stands or args.transform_stands or args.character_reverse or args.event
            or args.passive_bar or args.action_frames)):
        parser.error("--ffdec is required for a full export or active gun mark")
    generate(args)
