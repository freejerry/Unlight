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
    # Every other stand image a master character card names, keyed by its first card.
    "1002": ("public/image/standchara/standmon001_01.swf", "4d5cf9311fe3e789c1b4772002b819b0bc29efb3793f6d6acbd2fea289ce599e"),
    "1003": ("public/image/standchara/standmon001_02.swf", "eaa1ed00cdf1d85883096d2abc1f8f8861a63b023a92ffa6cc6c7c2070ff915b"),
    "1005": ("public/image/standchara/standmon002_01.swf", "31cfbd57bd782eae0957f0d87a4f4caafc7eefb78c55eaaf97c7c4a6a457bf88"),
    "1006": ("public/image/standchara/standmon002_02.swf", "df2c27c7bb3372f0c244e0de264c877f0fd6ea76fca7fb9f3f098f7bbc3a54db"),
    "1009": ("public/image/standchara/standmon003_02.swf", "85a229a6fd7d3f84b5a6bb3bbabefa57506ffc1bfa43dfd479dad765cc7b0d39"),
    "1010": ("public/image/standchara/standmon004_00.swf", "1064fcfa4f6bda40d0976a86dc22b90146041a627a08257da5c4ef7207f9e8ad"),
    "1011": ("public/image/standchara/standmon004_01.swf", "62e4e0b268e92e7379cf6606f043595dc9144ebf4464ec54d252077c04a7179c"),
    "1012": ("public/image/standchara/standmon004_02.swf", "c1377a966b5da112e62de2ad2d8456dfc7dfa849424ea3cce5d5c24d9c441791"),
    "1013": ("public/image/standchara/standmon005_00.swf", "33cad4017891b4df0886fbde968fe887e9a1d508376aa2a401d81dde2e04ef74"),
    "1014": ("public/image/standchara/standmon005_01.swf", "69c4ffe18fb8c2a01c91a6b83b18d5645b7f5fd4c0b1c68a8829dddbb51289f9"),
    "1015": ("public/image/standchara/standmon005_02.swf", "d64b600f4329b8621dcb6c9fe22afca16a4cd8e8aa2d752d5a7a74a213e19b49"),
    "1016": ("public/image/standchara/standmon006_00.swf", "13f95265d75de64cfb461771cf613cc5ca772e9844489fd3fb064d954ec7a37b"),
    "1017": ("public/image/standchara/standmon006_01.swf", "7aa61fc85f5f091d36ec8b98c0f6d81a54dd91633d75f4b73cdf0c1e840cc16c"),
    "1018": ("public/image/standchara/standmon006_02.swf", "d268c45186cf9349ff425ad93ccd64395034340a01ae59f94fa85db407d217e6"),
    "1019": ("public/image/standchara/standmon007_00.swf", "1296a06e80277a7e27eb6b229ab021f509d16406759c71212609f88fbfed1667"),
    "1020": ("public/image/standchara/standmon007_01.swf", "06f557c5af3cb47ff714e93d5f795a571727c543c8bcbac703746907960c5108"),
    "1021": ("public/image/standchara/standmon007_02.swf", "487fda4a1ecc89a22cda54c69ff2d580090008d0f969f00471fcee8f9210aa66"),
    "1022": ("public/image/standchara/standmon008_00.swf", "948c0182762d9c32cd20fc0321882f907254989b6f52e1f0ba6bdef4fab09e25"),
    "1023": ("public/image/standchara/standmon008_01.swf", "bd426abb36d6e4fadb843b551ed241e2a50d27a2598417858fa8fe0a50954cf9"),
    "1024": ("public/image/standchara/standmon008_02.swf", "844eef61baa32fd6058b824dbfe16629f1b5d09743d94308b2e92a5b2110e150"),
    "1025": ("public/image/standchara/standmon009_00.swf", "9cfd87c00df09b4ae9edfae8e72a06fed8f08794439fdf62753348f4087d016b"),
    "1026": ("public/image/standchara/standmon009_01.swf", "29228ea240a883781bcdd7f61e82ef1e021b5dfab03c937cda8efe9d0bcc57fd"),
    "1027": ("public/image/standchara/standmon009_02.swf", "ed3455eed3be79f97664339c79faa4d58327d313e89fd39834fc2bde74cec4ad"),
    "1028": ("public/image/standchara/standmon010_00.swf", "4dc8fbf63e5749b512cf0ef52a8b8a0c200d9f0bffb2ae37ed2069cb4f0a8ee3"),
    "1029": ("public/image/standchara/standmon010_01.swf", "f725c358198b71fa131b814cbc8fb0466235c2f8c7be9e8f8f2f0635b1be6886"),
    "1030": ("public/image/standchara/standmon010_02.swf", "d2969cbd8092b78f2db77a1f6db29970dbbf1b9bde35b8e9e1fc8e06038fe73a"),
    "1031": ("public/image/standchara/standmon012_00.swf", "01fefbd6927c41e0bb51b677b8c154d0015532bb976d7237c274730aec494cb3"),
    "1032": ("public/image/standchara/standmon012_01.swf", "5ffe0e6d28f08b2c3d1356c826ee4d74913211d19fa12d2ec555633c25cd7a03"),
    "1035": ("public/image/standchara/standmon011_01.swf", "c1d05cb5f083caff14c894790068020bb05570b73a67760885fd5e3c30872e35"),
    "1036": ("public/image/standchara/standmon011_02.swf", "9b822e6730f4831270c1ea7262b561e14c5f73a01d4f62480bdd625cc152177e"),
    "1037": ("public/image/standchara/standmon013_00.swf", "471c8eea6564d83712f6f1cbef1637e882b7584d881bfd05cef9a7d1e6c62066"),
    "1038": ("public/image/standchara/standmon013_01.swf", "6270bb160ae21f536e3ba1ae4ceea3677b0dc300ec23a457464fae0f5704f6bf"),
    "1039": ("public/image/standchara/standmon013_02.swf", "777b61ea02eba60321ead4433ab131be88bab32d493c92cf2d2cfb9c18c7276d"),
    "1040": ("public/image/standchara/standmon014_00.swf", "8bebcb9d850f9e442ee9188b093d2699172c39beeb0bc45bf40733de71ab87a0"),
    "1041": ("public/image/standchara/standmon014_01.swf", "84662e598628640c447603ddded9e86f16a3d4d39033ce87db1fe1a74d4b4ab5"),
    "1042": ("public/image/standchara/standmon014_02.swf", "f086fa835116bf2dd4c40721896839e8d6c66239859adbe74294d7d72c2af9cb"),
    "1043": ("public/image/standchara/standmon015_00.swf", "3cc7d6d75a9f420886c2a662cedb475df38a72d299e87f6a13a9d5c3aab6aeca"),
    "1044": ("public/image/standchara/standmon015_01.swf", "86fb1f00de6b0d6aa61b58eef01e7e5c46a86b9f4920d7ed12ad05fd848cefba"),
    "1045": ("public/image/standchara/standmon015_02.swf", "59410b7136e1330a250d39c45d07e07dc72fbc782172062e67ffbf8cdee409b8"),
    "1046": ("public/image/standchara/standmon016_00.swf", "49b1aadeb20793ee3fc44cc4fe6e8ba7e68ca5b608d92e8a93d8373044b99720"),
    "1047": ("public/image/standchara/standmon016_01.swf", "a88aff30483937a779e4f2e3854e95673b07ae244907deeac74baa17c3fa4609"),
    "1048": ("public/image/standchara/standmon016_02.swf", "5f35a02b0fb47d302dc87491931ae1442c7ca71ed22bc79f9c5332c6d54f2ad3"),
    "1049": ("public/image/standchara/standmon017_00.swf", "d193de2c0b95aafbf150fbba19d303d462e4c91ffa3f02501fe2c3432a958b9e"),
    "1051": ("public/image/standchara/standmon017_02.swf", "68261e8326662c78f0729fb408255bd2a74f71bb1542209e5c9ecfc76a7cd2a5"),
    "1052": ("public/image/standchara/standmon018_00.swf", "c14c92effebce29900af2f2b644024a6e744f99c591cf0d87f1ce8c72feb0b07"),
    "1053": ("public/image/standchara/standmon018_01.swf", "9ed7800847bcaec913de0faf4278dd300ae11d8ddd19a4ce1208ed0452c065da"),
    "1054": ("public/image/standchara/standmon018_02.swf", "a91b141c7f9a46fa308922645eb28a37b2cba483c1a1e13685ad7b4ffad05a5a"),
    "1055": ("public/image/standchara/standmon020_00.swf", "d5be2b662dba34c56531e108c1da34c93103bae24513368f37762383ac428a29"),
    "1056": ("public/image/standchara/standmon020_01.swf", "5fbe08a864b32b3bebbb184b666c49995a8c52aebb016cad628b66c01b7fc1e0"),
    "1057": ("public/image/standchara/standmon020_02.swf", "6c4e595621d09918275a68a73cf196365e052f7adaf3524dfe016d8b3a4399e6"),
    "1058": ("public/image/standchara/standmon022_00.swf", "c24cbc883fcaa62fa20ac158976cd82025422bcd64a45cd250371f96ab1ada6b"),
    "1059": ("public/image/standchara/standmon022_01.swf", "dd98e780d9ddc4272e42c7ab4796460ff3dc649ccc95d344f0fd7c580ecd7cb9"),
    "1060": ("public/image/standchara/standmon022_02.swf", "75afb34d27c9f398b95d0bffbc2554579e15b13bd3de987ddb4ab36be69f34ad"),
    "1061": ("public/image/standchara/standmon023_00.swf", "b17cb3612f1f67da063a4063016d0ff06e03d1bee4a533787a7ca8fccd3bbeb4"),
    "1062": ("public/image/standchara/standmon023_01.swf", "e6df9752b4a137751fc1eec23ddb4020d7a3bb5bd4fd2468db0a5bcc9d909a86"),
    "1063": ("public/image/standchara/standmon023_02.swf", "dce72ce48bb321ac508c5e3dadd6196e19e9450c227e114b9cb37f40725bda3d"),
    "1064": ("public/image/standchara/standmon024_00.swf", "313f33ee42a4a223b97b47a5b09707d4ea13f9da6a867fa7225e609750c19de0"),
    "1065": ("public/image/standchara/standmon024_01.swf", "1fdc149968aeaf5db8e809512ee3368f62325080b78f910ad07473427790761c"),
    "1066": ("public/image/standchara/standmon024_02.swf", "69ddcd909151312ed50e3640366a58d8c24f75269432bca3d28564b0c51421af"),
    "1067": ("public/image/standchara/standmon019_00.swf", "0086a31a6bf72daf5c8bd7b613f6eb876f5990ff8e9113b4094b58f6d94bdaa2"),
    "1068": ("public/image/standchara/standmon019_01.swf", "b242fce5a7838fe2d1cc504ab7d23d416b6a746ab92088046ee8d251634d7765"),
    "1069": ("public/image/standchara/standmon019_02.swf", "5dbeb5bd1ec83f0cfc01789e3a4e76cf49c2e18df2fc73b62f72e9246c920c51"),
    "1070": ("public/image/standchara/standmon021_00.swf", "62f71461f424e7bc1f99eada612258f63203ded4eccc74dfbd7d47aee6a0b029"),
    "1071": ("public/image/standchara/standmon021_01.swf", "75c5bed232ce1b6782d979a3824d161abdc4b72a3cfad0264f219dd3a13ba2dc"),
    "1072": ("public/image/standchara/standmon021_02.swf", "f763b8c663d1a3a6e0fb9b7f7944f451d0378ba89fbc5d66d22b1e708bd39114"),
    "1073": ("public/image/standchara/standmon026_00.swf", "a35c0ec360a27ed6bf739311aef77c91a54c02afd08515ed8f66cdb15168eed2"),
    "1074": ("public/image/standchara/standmon026_01.swf", "0234a569eac8b8e40effe0d257e66264fc0107753835a3d01ecfd75097cad388"),
    "1075": ("public/image/standchara/standmon026_02.swf", "3da4447dbcfdc688807ef410d468f1ca3c00b98a09318215f4de24093fe7d6ff"),
    "1076": ("public/image/standchara/standmon027_00.swf", "36676773347df63590b5fd45659b1baf50ec1663a8163d26a9a22f5d3fda469c"),
    "1077": ("public/image/standchara/standmon027_01.swf", "91fab8f4508a26e8a438f9c862111fd53227528478ea070c238b782a302cf62d"),
    "1078": ("public/image/standchara/standmon027_02.swf", "8d8402a8d92146f41a4b627b619a95b11ba59e069a3643549bfa9aa3314aea99"),
    "1080": ("public/image/standchara/standmon028_01.swf", "485fba886b5fe8f717cbca1519ee4a2e6585465e3d57d0dc81e6193bf627caeb"),
    "1081": ("public/image/standchara/standmon028_02.swf", "5b873df4646c107a38c85280b5d9c84d1f4ba0ea27ce5387e061a86726820b14"),
    "1082": ("public/image/standchara/standmon029_00.swf", "3f6c02bdb7f718d299eea6f8eae37536cdcb200ef0c524b03d992063e4921559"),
    "1083": ("public/image/standchara/standmon029_01.swf", "f7cfb31cdbbd395b494728b6951ee19f769f5683b0cb0d25baf718a1c4a5fe72"),
    "1084": ("public/image/standchara/standmon029_02.swf", "a2475f9949400870804f3db83cfd9aeb47f2e8cfa8c586c241b1fa92cd12dac1"),
    "1085": ("public/image/standchara/standmon031_00.swf", "896994d89f6e676ac63247a0c1ee8a9a8c35a6929463c6fc213933d3a153fbee"),
    "1086": ("public/image/standchara/standmon031_01.swf", "3caf4410d9c9e0ab57b36230677e4f051339a7ea02de2991324a3cc2c7f4848c"),
    "1087": ("public/image/standchara/standmon031_02.swf", "4622efe206375afacf2b445c475d57684fec9c12a8f33f0565a8bc375fa088b4"),
    "1088": ("public/image/standchara/standmon032_00.swf", "d0cb9b49a4c0426dc0ce276e78d236bdae6b8510bc3f968e706d13fac3f82e5b"),
    "1089": ("public/image/standchara/standmon032_01.swf", "853f50a2bd73501a441ef2277159a9c0f345c226c951a5de8c831accce098cef"),
    "1090": ("public/image/standchara/standmon032_02.swf", "938e734e8ecc44a241fb0078fd0ae699a576107efaac2b05c63832a5457fc917"),
    "1091": ("public/image/standchara/standmon033_00.swf", "121161bdd28f83e5d869acc0423c9472bd348f3d02b8e2e87d6aaa76b99cd4b4"),
    "1092": ("public/image/standchara/standmon033_01.swf", "b9882bce6606f0ad0f1515f1722df8fe5cd67eb24b0b738ead6dbf0c5c76d814"),
    "1093": ("public/image/standchara/standmon033_02.swf", "be6538dfb11276d325f4950879b39c865adb1f0e25e973607e327bc02e1445b3"),
    "1094": ("public/image/standchara/standmon034_00.swf", "7542e77c155f1f0af84254771370dd5d6c480d96ccf46c9619743427081ec298"),
    "1095": ("public/image/standchara/standmon034_01.swf", "d3858c03e01a07f63c9f99f017c8e006efb1a6faaaa2e6e1fd5c603546519b97"),
    "1096": ("public/image/standchara/standmon034_02.swf", "273a6a122ab5602c7130173c97403a47dfbd76bd5796b4565ba3632514213669"),
    "1097": ("public/image/standchara/standmon035_00.swf", "eb0a2681ccbbdb3c727f98dbb7619a279822cf1daa5b5ba752ff6d25a69fa767"),
    "1098": ("public/image/standchara/standmon035_01.swf", "88270b4553fe4e653eb400a660d648062ee26866b5f05730bb945980528e993c"),
    "1099": ("public/image/standchara/standmon035_02.swf", "7c876de54b980ffd81b423e354fcfdd6f45708eed710a2c0b42130307774fad1"),
    "1100": ("public/image/standchara/standmon036_00.swf", "d76eeae9f75318196d829e4defee99c17c6ba419e76699b160564487e87119c7"),
    "1101": ("public/image/standchara/standmon036_01.swf", "66a55d82b5df877c565846f3b8e7db5dcdb67aaa1b6654f68d09b4f59fbc28c7"),
    "1102": ("public/image/standchara/standmon036_02.swf", "669c45e3c42e9c563d91064e07c3f0f84b61609011fa1c4ea088d06d60ad88b3"),
    "1103": ("public/image/standchara/standmon041_00.swf", "588d4cd9e6bdda3dd9110afe5835ef7765841b1182da8166b1899c17b03aec74"),
    "1104": ("public/image/standchara/standmon041_01.swf", "d62ef1c4274de72692b4ce13ec4e10c39db3589388b4773b8425cbb091634c8d"),
    "1105": ("public/image/standchara/standmon041_02.swf", "8bf1a2fee325eda88ba4ea3133651d3b49b2d2e164f6534f7f52432194c989a1"),
    "1106": ("public/image/standchara/standmon042_00.swf", "8e6beb70d99d77d6949f9ef017fccc2905cbac38f98bc132d6361bd6be02c54b"),
    "1107": ("public/image/standchara/standmon042_01.swf", "4338f60986a76d8ee31b6c6fedac54c5746ce695335ad362893477d0002d359a"),
    "1108": ("public/image/standchara/standmon042_02.swf", "669648869f694c9e7b6417050063dfb498a46ef20df2d31185fded881408b350"),
    "1110": ("public/image/standchara/standmon043_01.swf", "3ec14cc6439c142a7d3c5c3ec2d061dd11a64d86c0f7101252ad3c6ada6f475b"),
    "1112": ("public/image/standchara/standmon045_00.swf", "bfa3c90ea3e6f60fbc18a53d4d23d86f19f2b85f597d6b3f7874c1b407425432"),
    "1113": ("public/image/standchara/standmon045_01.swf", "2e04e300131f270ee0b5a021d56f179c36eabb159fc08bfc65f0ef0288207b2c"),
    "1114": ("public/image/standchara/standmon045_02.swf", "c993cec816fba57708cf843363d095d97bdb68efb05761c6c781a6bdc23e8ded"),
    "1115": ("public/image/standchara/standmon046_00.swf", "4a16601437ef96bb5dccc07dabd0e60c464fb9063ae2f15d1fdd9cb1650e8be8"),
    "1116": ("public/image/standchara/standmon046_01.swf", "4d886864b6cdc197e70a8ddccdc466b3f541ea63fdff96112c2553f1b3dcf916"),
    "1117": ("public/image/standchara/standmon046_02.swf", "321186cc29bf7983fcda8701851429c1e4d1d57cf8154a2ed179108b2964669b"),
    "1118": ("public/image/standchara/standmon047_00.swf", "75052a6d69099ca9e343854e4f6b8b7e00656a15160c86b503e234539a0cedcc"),
    "1119": ("public/image/standchara/standmon047_01.swf", "cca49a414e957f8af747d0afaa564cb5a88b61066f09745cf9671c0e7acf839c"),
    "1120": ("public/image/standchara/standmon047_02.swf", "b994fb27c2a989051db051d708b811fec2cb7a7ff1bec50c97988510e62d3028"),
    "1121": ("public/image/standchara/standmon049_00.swf", "df3c233f540b66eb84d5299e5e813a6b4478d1e2997c51028e92b41a1997c767"),
    "1122": ("public/image/standchara/standmon049_01.swf", "903477ee4675e7308681634537f2a0406b4259584f41c0968dbc6d1afa9f2a70"),
    "1123": ("public/image/standchara/standmon049_02.swf", "cf54af3e5de1e95a85965ed8e97e4112f760d4746fc2630334c1d1f594f5dbb5"),
    "1125": ("public/image/standchara/standmon050_01.swf", "237dbe2cbef39404fc37451ae27fbf0791680b86bee6dbcb6e885b6a07b94dc3"),
    "1126": ("public/image/standchara/standmon050_02.swf", "911c53285a82107ead0272772c8ad106e987382532f62730837620e25c7a410c"),
    "1127": ("public/image/standchara/standmon054_00.swf", "71ec526a9661ada43fdc91a352880a059aff7d8eacd5039e15c9f6169f3f713f"),
    "1128": ("public/image/standchara/standmon054_01.swf", "ff8c4e9687a46e86c36c3b00ca803695717c43f5a07243867e3216b65f92aed2"),
    "1129": ("public/image/standchara/standmon054_02.swf", "420c8e074bb48c4d75ea44ea9e58d697102437f69af2bf9dd3d34b1ccb5314fc"),
    "1130": ("public/image/standchara/standmon055_00.swf", "d6dd514c426db952f56faac322a119a195807dcb3bece8ead4246444271bcef1"),
    "1131": ("public/image/standchara/standmon055_01.swf", "df4946efcada5df41e7c538e8362b5d6eb7915e0288fb338b13d4910d809a2d4"),
    "1132": ("public/image/standchara/standmon055_02.swf", "13c8a7ca2c3785bbc52ba9896dffefae88b58378f710f2f9233ff660d0249c2d"),
    "1133": ("public/image/standchara/standmon056_00.swf", "fa09b351fba8cfdd6220a11c5814293e16873b1aa12732ffa3badb04785171c2"),
    "1134": ("public/image/standchara/standmon056_01.swf", "1c1c6bf6ee77569b0ee211e7d4cce4d9f3facda5168fa1de41d898edab0f80b8"),
    "1135": ("public/image/standchara/standmon056_02.swf", "d495328e095ef4d545d4b7f71959509fcecc34669a6f963ab9829cf498ad21ad"),
    "2011": ("public/image/standchara/standchara02n.swf", "a5da4d5dc59739a8af55f369c8e87457f3a294cda27f13753dccb3a98e5e996e"),
    "2021": ("public/image/standchara/standchara03n.swf", "5e4106c3fc28d3d49ef8170ed92220dd952afdf39b84194997536484d2830089"),
    "2031": ("public/image/standchara/standchara04n.swf", "1c13614e55d14d36b0310b2a6988c9f62072f7db9fc5bd6d5f49bdf37d6fed29"),
    "2041": ("public/image/standchara/standchara05n.swf", "a0e2bfba50dcebb58c94f0166c063ca33a7d036d154d6b728565577290dcf5a4"),
    "2051": ("public/image/standchara/standchara06n.swf", "2b670a2a196faf7582ac8739114031a95e86afac479ab696af32cf963edee016"),
    "2061": ("public/image/standchara/standchara07n.swf", "2b27b6773e45da79ca97ebc9768101afcff9f79354d9602ab1840631d5a564a8"),
    "2071": ("public/image/standchara/standchara08n.swf", "de1a3cae08ca038ec6bd57694b88db17812fc02eb46e93f177cbba8a3f26693f"),
    "2081": ("public/image/standchara/standchara09n.swf", "f7d73028305a6de205d1135f17f0ba946def4d94095b55424561ef9f6aa9c18d"),
    "2091": ("public/image/standchara/standchara10n.swf", "733d3b9d3a521b2b777f85f276d7901bd0ebfbe4b1de4aa4d7facd79c69b7075"),
    "2101": ("public/image/standchara/standchara11n.swf", "d5e1e3a3030a43798c1d8610963cedb2e82e22e9287d8dee5625120150f3b55c"),
    "2111": ("public/image/standchara/standchara12n.swf", "ff57f09c34c70b5028700d055070d5fa897201bc1456e0dabb2e727f6fea9bbb"),
    "2121": ("public/image/standchara/standchara13n.swf", "5cb5afccba7d40cd499ca94a4fe5f77188ab2a5c862898febad1b2e901eaedec"),
    "2131": ("public/image/standchara/standchara14n.swf", "1c0a58403854379e1815e46739613c4ba5dcb4abf9d1b5fb325a766d8b14b60c"),
    "2141": ("public/image/standchara/standchara15n.swf", "712c74aa078afbefd223a2c0f9ce9ee74bb0717c982abef8f9887dfe84c251a9"),
    "2151": ("public/image/standchara/standchara16n.swf", "f273c89778f6f07c5eccbff75dca0004f61fe2bf30ab14b88298a72ca05c95e4"),
    "2161": ("public/image/standchara/standchara17n.swf", "18e2088d95dd8755692c0546e874cc12697369b08f59274f2497ca242c15a15f"),
    "2171": ("public/image/standchara/standchara18n.swf", "8ab8d47d2689179ee2815e458d60b83958b712b0442e9a2dc2370a5916e28efb"),
    "2181": ("public/image/standchara/standchara19n.swf", "f942033024058298f904b9f2c48cf4f4efdfafe6bed7fcad1cd694ece99929fd"),
    "2191": ("public/image/standchara/standchara20n.swf", "c94b100946fd2ef93fdea789334e03d167da73e75077156625d471a61a3a895c"),
    "2211": ("public/image/standchara/standchara22n.swf", "05b0cf62f771df78c8823b4a82a29327502329231ecbf2a56210a53fa6b48552"),
    "2231": ("public/image/standchara/standchara24n.swf", "fced93cac2614d44f2c0ce3db2068d832870f084beed3b4af99c7c3c24cd4ae9"),
    "2251": ("public/image/standchara/standchara26n.swf", "1a5d591c212978a0d253f017388c002c2f0aafac27646e5f823a0b694db320ff"),
    "2261": ("public/image/standchara/standchara27n.swf", "60c7e9d82e35fc3c69a14bbb84724f49147444706900c46d520bc2c7f736f018"),
    "2271": ("public/image/standchara/standchara28n.swf", "5f20c74c107c7ec3fe9c23d6c4c046d7c02054812b0a0331f5a04bc47aff50e7"),
    "20001": ("public/image/standchara/standmon025_00.swf", "b3a077e2aae884bfbbf85575362aa5a4cbdd9866b5720d9c4001014a18647810"),
    "20002": ("public/image/standchara/standmon030_00.swf", "4a95e3459f573d4fc0ab66786089102db143b034743cebdbeac0298c59afa075"),
    "20003": ("public/image/standchara/standmon037_00.swf", "d711bfecd06946c93988c45314c2664ca51856dda3d62321e0a0bdcb885ee7f3"),
    "20005": ("public/image/standchara/standmon039_00.swf", "27a6e326731370aa19c4d1769b36db9633ccca57a6b53f5e13df6a741d01753f"),
    "20008": ("public/image/standchara/standmon048_00.swf", "c55b82a3bf58aff8d9a7e7ac9595bcf6156f61b3156c63b8a0f1fcc1a20aaa4c"),
    "20014": ("public/image/standchara/standmon059_00.swf", "c02fcfde3dfb68abface1b9e6969cc1da8bdbd4df070a7f3e16beaa63ddfec46"),
    "20015": ("public/image/standchara/standmon060_00.swf", "9bacc9568bf8d008b07b388622cc511d31ad124fa363b676c46893e1677fe481"),
    "20016": ("public/image/standchara/standmon061_00.swf", "bd415885b614a95670072286d0297bfc09242565943fc0ca2a2a5da4a7298299"),
    "20019": ("public/image/standchara/standmon064_00.swf", "1277fdb42f8d1d610dc4ff3c967de99d663597f2dfdcb29c7db8a14cc9769715"),
    "20021": ("public/image/standchara/standmon065_00.swf", "05a3f87d45b442bbc68959167b5aab766b80158c68088ef08ea4e5992050fe58"),
    "20022": ("public/image/standchara/standmon066_00.swf", "82718a5cbe2eea4070977d60e6b6706b2a120ed2f27f1300b29eb6de3d0aa5bb"),
    "20025": ("public/image/standchara/standmon067_00.swf", "4b2174e8903053f908d51d365e4e4fd681e1124d1c0c3a419280971b64b67011"),
    "20026": ("public/image/standchara/standmon068_00.swf", "5935c6bca5508078485faba339cc6fed3da0ddb47749ec26067afdce0701e806"),
    "20027": ("public/image/standchara/standmon068_01.swf", "a6bcb67fb6e5259012b089e12cbb723f3c3b4acebfa1774f8e20f5df095858e6"),
    "20028": ("public/image/standchara/standmon068_02.swf", "a4203c6d31bd28ebc50005db5c0e40cbfe94d13673a1a223e1b54de101ba3bef"),
    "20029": ("public/image/standchara/standmon069_00.swf", "2cbc315b198c359185e6370bd4291751b78ea8e8b20959c047a1199c1c41647c"),
    "20030": ("public/image/standchara/standmon069_01.swf", "798bf29db1db45cfab677eeafddc80720f0e6db6cfcedd2625064177861d5253"),
    "20031": ("public/image/standchara/standmon069_02.swf", "f04f3c300ba07d47c91421e59c24cff7e2a0c9edef791e7c7fa7166bbeb9080b"),
    "20032": ("public/image/standchara/standmon070_00.swf", "0f175a495110bd7307fdd5929bdb6ede3f555e150b950cf5ad9711fbdec6aa51"),
    "20033": ("public/image/standchara/standmon070_01.swf", "1eaba06447ff7fca7f55850f0c2606968ed6e3912d0fbade994bf7ad9c01f71f"),
    "20034": ("public/image/standchara/standmon070_02.swf", "721b8e8b20ce4100732c07c8b462cb199eaf85c3f294920e70e8f45cadc1253f"),
    "20036": ("public/image/standchara/standmon074_00.swf", "a12cbe076a4e45158b5edff253741d22059f3a868c7cf748b10f214a8fed839d"),
    "20037": ("public/image/standchara/standmon074_01.swf", "8e3ed688dfbac4ff83c8216e5a060c59fd26abdd7168cf0e53255994bd04e8f0"),
    "20038": ("public/image/standchara/standmon074_02.swf", "b390e245a409cdce9642e1e17b2f1ce140252b764924225f98c97593533e20a2"),
    "20042": ("public/image/standchara/standmon073_00.swf", "841b7a97db32a7796ca9e8a988141e9c4d7e6350ac8c19f9b89769fee72c7075"),
    "20043": ("public/image/standchara/standmon073_01.swf", "87eb881364d4fd31a4fc0185aaa43f65f43702fc48c07ffc830f68e55be1827b"),
    "20044": ("public/image/standchara/standmon073_02.swf", "1eb1f0bce2aed3aa7994bd8f63821904753c0f3e6bed8e2880eb1d817a900cf8"),
    "20047": ("public/image/standchara/standmon075_00.swf", "ad8afbdca73d1896ba767739799650214efd3da7b37c4536ba659c1d5546b204"),
    "20048": ("public/image/standchara/standmon076_00.swf", "b9bc6984c132040021f327da8971994d0b7be1159c036477d9f5fb4005aa893b"),
    "20049": ("public/image/standchara/standmon077_00.swf", "39a8aacfe4722c500abd9908d41873ed1d2967223479fb95197ccb7713d159cb"),
    "20050": ("public/image/standchara/standmon077_01.swf", "f9291bef3e3e73f1bcda644c9d1e37a6c04382b02c495aac2c08fd2bdad8bc43"),
    "20051": ("public/image/standchara/standmon077_02.swf", "84088a6bdf481bf692eed3cf8d35974388b3a9df80a045ebe9e43a2fbc9dd181"),
    "20052": ("public/image/standchara/standmon078_00.swf", "369554d3482a5c76f571134c175e12fb2c1b32756dfd7c03d4f6f6f2aac49af6"),
    "20061": ("public/image/standchara/standmon079_00.swf", "4e6c57f9d712c08220f6a0a0ab8ba169a9900b067981bae6260be92dd7f34ecd"),
    "20062": ("public/image/standchara/standmon079_01.swf", "4e6c57f9d712c08220f6a0a0ab8ba169a9900b067981bae6260be92dd7f34ecd"),
    "20063": ("public/image/standchara/standmon079_02.swf", "4e6c57f9d712c08220f6a0a0ab8ba169a9900b067981bae6260be92dd7f34ecd"),
    "20064": ("public/image/standchara/standmon080_00.swf", "73dd47f75da2bcb1cbcf36fafa5363ed3d357ef85cd434c42f901eb8a2141c68"),
    "20065": ("public/image/standchara/standmon080_01.swf", "73dd47f75da2bcb1cbcf36fafa5363ed3d357ef85cd434c42f901eb8a2141c68"),
    "20066": ("public/image/standchara/standmon080_02.swf", "73dd47f75da2bcb1cbcf36fafa5363ed3d357ef85cd434c42f901eb8a2141c68"),
    "20067": ("public/image/standchara/standmon081_00.swf", "2b5e0d2ee2e3a44a874293fd11f9d5b6e53338e571f23b13cb895c0ef0ff4daf"),
    "20068": ("public/image/standchara/standmon081_01.swf", "2b5e0d2ee2e3a44a874293fd11f9d5b6e53338e571f23b13cb895c0ef0ff4daf"),
    "20069": ("public/image/standchara/standmon081_02.swf", "2b5e0d2ee2e3a44a874293fd11f9d5b6e53338e571f23b13cb895c0ef0ff4daf"),
    "20085": ("public/image/standchara/standmon082_00.swf", "9a11a0530c38c5dee6bdc0467eaefa5601f5b42759b4a356aec86cb9b9f718f2"),
    "20086": ("public/image/standchara/standmon082_01.swf", "2bcf988e9dffc51761ec500f11079c0e65e623308a7262351b59cff6ad23837a"),
    "20087": ("public/image/standchara/standmon082_02.swf", "de2356f8bd756c313d6a63cb81540b30a4f1e07473b6b29eeb4a2be03b27349c"),
    "20089": ("public/image/standchara/standmon083_00.swf", "42d32ddb0cf673e55d5ae2b5b3164eff066760129b859cc7a23e94a8112c132b"),
    "20090": ("public/image/standchara/standmon083_01.swf", "c47cc71cc393dddadf0c99ed3489e0ad072a5a5f553b26d3914a47b2160657f5"),
    "20091": ("public/image/standchara/standmon083_02.swf", "e68f6530956323dd262c691a343e704d7cabbc1b76e299ddb51afe49d273446f"),
    "20097": ("public/image/standchara/standmon085_00.swf", "cd8155eb8b9f0b70b8fcbba8e2729a30001a79067ce5e36289443a18584c8369"),
    "20118": ("public/image/standchara/standmon086_00.swf", "bccd729f3db88b1405fd0325865662e172f8ceec99163ea9a2c2f47605b6ffd6"),
    "20124": ("public/image/standchara/standmon087_00.swf", "4e4525ebe82d0a54994dd14c419fddd43e5794e675d0330d6b96c7bc2bcfc596"),
    "20130": ("public/image/standchara/standmon088_00.swf", "a726cabe06f8f3f694b6142a43061b40fcd513841fa78faaa9ebde5566bce694"),
    "20136": ("public/image/standchara/standmon089_00.swf", "c7faa4014192023e6ab595c424c5f6679194f21e931af9cfad5016d817aaf189"),
    "20142": ("public/image/standchara/standmon090_00.swf", "91afa76738e8e88f0bda09abd399c20ffcd3b4cce7441971ae28837b75399903"),
    "20160": ("public/image/standchara/standmon091_00.swf", "a182cd9b5cd45853be1cc61d988f506c7913e08e8f87f2e4a785b32f49e3692a"),
}
SHADOWLESS_STANDS = {"20020", "20011", "30010", "30011", "30012", "1037", "1038", "1039", "1040", "1041", "1042"}  # Their original shadow shapes are wholly transparent.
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
    # Every EventCardValue movie an ActionCards.csv row names. ActionCardClip asks it for the upper value's frame.
    "card_ev_000.swf": ("public/image/card_event/card_ev_000.swf", "349927f4d53b095081adb2f96f5175d224e9c2081262bd47daeacfaea08053a4"),
    "card_ev_050.swf": ("public/image/card_event/card_ev_050.swf", "1d9dc72961acb4f0706ace69ea14a5517e9756382a262cde5344867e924853fd"),
    "card_ev_100.swf": ("public/image/card_event/card_ev_100.swf", "bdf74d43abfbba00b4d1484a97591c5eac862dbe86bbbc369f97e645bec6e095"),
    "card_ev_110.swf": ("public/image/card_event/card_ev_110.swf", "e2ad6f0981fcb4eb782432777e4cfe357a2c87aba03e32c74110b650e3d9a66a"),
    "card_ev_120.swf": ("public/image/card_event/card_ev_120.swf", "8034e21c9b302cb0d3bd2d030a897198147409b49d30afe7ddd6b2b50f6e3710"),
    "card_ev_130.swf": ("public/image/card_event/card_ev_130.swf", "45d1d30b19d0748256efd6c5599d51e8affb2f4d45a6fd20eef575c1af8d872b"),
    "card_ev_140.swf": ("public/image/card_event/card_ev_140.swf", "3262dedf9d7eb12997c491b7548aea4101c1b6e365af3a5518e4fab71eb8cf07"),
    "card_ev_150.swf": ("public/image/card_event/card_ev_150.swf", "d71a6f0d513b26fb43af605abe8cbc6f0444a7de5654652db2e21ce876b132ff"),
    "card_ev_151.swf": ("public/image/card_event/card_ev_151.swf", "b2dd37e81db079327227ad908897fb964bcb51c5c182b726e2a19821611cd270"),
    "card_ev_152.swf": ("public/image/card_event/card_ev_152.swf", "8e06db7661abdfb6316bbc524614b6705e6797a829542103efdf6e4366e3f030"),
    "card_ev_153.swf": ("public/image/card_event/card_ev_153.swf", "0b3d60eada637493ca2830d2aa56d1b1729e2c1e4f694527ed134b011ca5a57a"),
    "card_ev_155.swf": ("public/image/card_event/card_ev_155.swf", "93d90edec4c7527a81f384df49fe1f81861c0609b29f768cbf5f160e2d215835"),
    "card_ev_156.swf": ("public/image/card_event/card_ev_156.swf", "127d52d856b93686ea82e22090c09207ee49dc78262f947bf791f96b7af5e373"),
    "card_ev_157.swf": ("public/image/card_event/card_ev_157.swf", "d4d42ce75d330080579d4ec2c483d492b2b06e99f43719741a2605d4ec516ff0"),
    "card_ev_158.swf": ("public/image/card_event/card_ev_158.swf", "8406c832a60251f32094d7200a668fddc8ac0100b428d1477c8810d929136b8b"),
    "card_ev_160.swf": ("public/image/card_event/card_ev_160.swf", "02d4e1e96cf9690aa7df8463ff01b823058e2632071ff74366c549404d158668"),
    "card_ev_165.swf": ("public/image/card_event/card_ev_165.swf", "5424dd292ed2e8ef3f4d1bf952d8a6c9a40fb6a6d7e426ca18733cd646ed0874"),
    "card_ev_170.swf": ("public/image/card_event/card_ev_170.swf", "e237d923a32540f25c607138706cd4b4d332e93b3545439d71ea954aa96c39c1"),
    "card_ev_300.swf": ("public/image/card_event/card_ev_300.swf", "63958f6178c1d36ff712c29d3029011b73520946b782013f48b61ba4043394ce"),
    "card_ev_304.swf": ("public/image/card_event/card_ev_304.swf", "a3d06b427ae89e6d39cb7c080e9800b65864c4093e09f69dcbf6c378d078a331"),
    "card_ev_400.swf": ("public/image/card_event/card_ev_400.swf", "0371a17c095658fc3f65b15085dcca4a2a4a5a08e4e5d3e206796441f7398d5c"),
    "card_ev_500.swf": ("public/image/card_event/card_ev_500.swf", "f513fe9d419bd1c73ed1cf13cba7ef3dbdb6dcff6072e27e2514fde225b39a65"),
    "card_ev_501.swf": ("public/image/card_event/card_ev_501.swf", "19bac364cbf881da4533f02d207bbaece7e9249f58f543dbf02edd8abee7c57e"),
    "card_ev_502.swf": ("public/image/card_event/card_ev_502.swf", "b97f1ff400274ac778c51cc4388da7fe55ef39c7a45dfa61b6df17f64bf4eaf5"),
    "card_ev_505.swf": ("public/image/card_event/card_ev_505.swf", "aa4a4626f21b5630866afed2b948ce51a6a166a890657f58f8912121aa0824bc"),
    "card_ev_506.swf": ("public/image/card_event/card_ev_506.swf", "7fd2d4435a7a1680d0585febd571a5f40dc06fbcff5235fb35debc94689434e7"),
    "card_ev_520.swf": ("public/image/card_event/card_ev_520.swf", "bd44ec3bce66e81394290d12f5460b287a188818ad24065b9e676158450305c2"),
    "card_ev_521.swf": ("public/image/card_event/card_ev_521.swf", "aa1545e9c2f880e091807261953e4986cffbf5193b1c7e34a910429684afd9bd"),
    "card_ev_522.swf": ("public/image/card_event/card_ev_522.swf", "9ffdfcc89410b7c44e573c00a5879e7392182b8a7073d329e428f74078ca9ade"),
    "card_ev_700.swf": ("public/image/card_event/card_ev_700.swf", "e905a74431ea609bbfa83fd9cfea74db6d62277ceeb084dc04cb2d19ef9b2738"),
    "card_ev_950.swf": ("public/image/card_event/card_ev_950.swf", "97c8326da69f04bb4a168b5b78b5552c71c138c9ed1601532b60f3d573b5dfec"),
}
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


# ActionCardValue shows its root child 1 (on_atk, on_bow, on_def, on_mov, on_str) while the card counts. Every
# value movie authors that ribbon the same way: #14 holds the opaque mask #3, then the line #8 and the additive
# shine #13 (blend 8). Name, then the frames each loop shows before its frame script jumps back to frame 1.
ACTION_MARKS = {
    "1": ("atk", 31, 28),
    "2": ("bow", 31, 28),
    "3": ("def", 29, 29),
    "4": ("mov", 31, 28),
    "5": ("str", 31, 28),
}
# EventCardValue shows the event movie's on_mov (upright card) or on_mov_u (turned card, the same sprite rotated
# 180 degrees about the card centre, so it too sits on the top edge as seen). Every card_ev movie builds on_mov from
# acmove's line #8 and shine #13 at the same offsets, but its holder #14 stops on frame 2 and both children loop
# back to frame 1 from frame 30, as in acdef: 29 frames each. acmove's renderer keeps the shine inside the value
# mask, which the event holder lacks; the unmasked shine reaches at most one pixel further.
EVENT_MARK = ("ev", "4", 29, 29)


def action_value_mark(args, save, key, mark=None):
    from extract_onboarding_tutorial_battle_hold_art import bits, encode_matrix
    from extract_quest_feat_art import render_frames, tag_bytes

    pin = VALUES[key]
    name, line_count, shine_count = mark or ACTION_MARKS[key]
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
    # #8 originates at (-526,-827) in #14. Display the intact #14 above its opaque mask #3, whose zero red
    # channel measures white shine coverage.
    actors = place(8, 1, x - 526, y - 827) + place(3, 2, right, y) + place(14, 3, right, y)
    frame_count = 31
    content = stage + pack("<HH", 24 * 256, frame_count) + definitions + actors + tag_bytes(1, b"") * frame_count
    content += tag_bytes(0, b"")
    with TemporaryDirectory(prefix=f"unlight-action-{name}-") as temporary:
        scratch = Path(temporary)
        movie = scratch / f"action-{name}-mark.swf"
        movie.write_bytes(b"FWS" + bytes([9]) + pack("<I", len(content) + 8) + content)
        frames_dir = scratch / "frames"
        # The bounded export's 96 MiB budget counts this process too, which holds the decoded assets by now.
        render_frames(args.ffdec, movie, frames_dir, heap_mib=32, rss_budget_kib=512 * 1024)
        lanes = []
        for lane, (lane_name, symbol, count) in enumerate((("line", 8, line_count), ("shine", 13, shine_count))):
            offset = card_width * lane
            frames = []
            for number in range(1, count + 1):
                with Image.open(frames_dir / f"{number + lane}.png") as image:
                    if image.size != (2 * card_width, card_height):
                        raise ValueError("Unexpected original action mark viewport")
                    frame = image.convert("RGBA").crop((offset, 0, offset + card_width, card_height))
                if lane:
                    # Flash adds white before interpolating opacity. White
                    # alpha over the opaque card reproduces that blend.
                    coverage = frame.getchannel("R")
                    frame = Image.new("RGBA", frame.size, (255, 255, 255))
                    frame.putalpha(coverage)
                frames.append(frame)
            boxes = [frame.getchannel("A").getbbox() for frame in frames]
            boxes = [box for box in boxes if box]
            if not boxes:
                raise ValueError(f"The original {name} mark {lane_name} is empty")
            box_left, box_top = min(box[0] for box in boxes), min(box[1] for box in boxes)
            box = (box_left, box_top, max(box[2] for box in boxes) - box_left, max(box[3] for box in boxes) - box_top)
            frames = [frame.crop((box[0], box[1], box[0] + box[2], box[1] + box[3])) for frame in frames]
            sheet, columns = atlas(frames, box, columns=8, allow_empty=True)
            evidence = {"sourceBlendMode": 8, "sourceOpacityReferenceShape": 3} if lane else {}
            file = save(f"action-{name}-mark-{lane_name}.png", sheet, pin, sourceInstance=f"on_{name}",
                        sourceOuterSprite=14, sourceSprite=symbol, sourceFrames=count, sourceBox=list(box),
                        renderer="JPEXS FFDec 26.6.0", rendererSha256=FFDEC_SHA256, **evidence)
            lanes.append(dict(file=file, x=box[0], y=box[1], width=box[2], height=box[3], columns=columns,
                              frameCount=count, delayFrames=1, reducedFrame=7, blend="normal"))
    return dict(framesPerSecond=QUEST_STAGE_FRAME_RATE, layers=lanes)


def action_value_marks(args, save, values):
    for key in ACTION_MARKS:
        values[key]["mark"] = action_value_mark(args, save, key)


def event_value_mark(args, save):
    name, key, line_count, shine_count = EVENT_MARK
    return action_value_mark(args, save, key, (name, line_count, shine_count))


def share_def_shine(values, event_mark):
    # acdef's holder #14 has two frames and stops on frame 2 by script, which FFDec does not run: its render loops
    # the holder, dropping the shine every other frame. Its shine #13 is the same coverage as acmove's, which the
    # event mark renders whole with the same 29-frame loop and box, so the defence ribbon uses that strip.
    layers = values["3"]["mark"]["layers"]
    shine = next(layer for layer in event_mark["layers"] if "shine" in layer["file"])
    layers[[i for i, layer in enumerate(layers) if "shine" in layer["file"]][0]] = dict(shine)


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
               or args.action_marks or args.action_frames)
    if args.action_marks or not partial:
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
            layers = list(timeline(movie.movie))
            picture, columns = atlas([render(movie, frame, CARD_VIEW, skip=MARKS) for frame in layers], CARD_VIEW)
            # EventCardValue.onMark / onMarkUp find these by name; a movie without on_mov_u marks no turned card.
            marks = sorted({placement.get("name") for frame in layers for placement in frame} & {"on_mov", "on_mov_u"})
            values[name] = {"file": save(filename, picture, pin, sourceFrames=len(layers)),
                            "columns": columns, "frameCount": len(layers), "marks": marks}
        return values

    if args.character_reverse:
        index["characterReverse"] = character_reverse(open_movie, save, args.assets)
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.passive_bar:
        index["passiveBar"] = passive_bar_art(open_movie, save)
        index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        return

    if args.action_marks:
        action_value_marks(args, save, index["actionValues"])
        index["eventValueMark"] = event_value_mark(args, save)
        share_def_shine(index["actionValues"], index["eventValueMark"])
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
    action_value_marks(args, save, values)
    event_mark = event_value_mark(args, save)
    share_def_shine(values, event_mark)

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
             "actionValues": values, "eventValueMark": event_mark, "eventValues": events, "actionControls": controls,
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
    partial.add_argument("--action-marks", action="store_true",
                         help="refresh the authored active value marks (on_atk ... on_str) in an existing output")
    partial.add_argument("--action-frames", action="store_true",
                         help="refresh only the action card front and back frames")
    partial.add_argument("--event", action="append", choices=EVENTS,
                         help="refresh only this event card face in an existing output (repeatable)")
    args = parser.parse_args()
    if args.ffdec is None and (args.action_marks or not (
            args.stand or args.result_stands or args.transform_stands or args.character_reverse or args.event
            or args.passive_bar or args.action_frames)):
        parser.error("--ffdec is required for a full export or the active value marks")
    generate(args)
