#!/usr/bin/env python3
"""Bundle the original clips used by the rewritten story and cut-in players."""

import argparse
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
import re
from subprocess import check_call, check_output


ROOT = Path(__file__).resolve().parents[2]
ASSET_REPOSITORY = 'https://github.com/ni-light/Unlight-Images'
ASSET_REVISION = '0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e'
CLIP_NAME = re.compile(r'cutin[0-9a-z_]+\.swf')
STORY_NAME = re.compile(r'"((?:quest_story|eventstory)_[a-z0-9_]+\.swf)"')


def feat_sources(assets):
    baked = json.loads((ROOT / 'source-login/quest-feat-art/index.json').read_text())['feats']
    with (ROOT / 'app/server/data/csv/ja/Feats.csv').open(encoding='utf-8-sig', newline='') as source:
        names = {
            row['effect_image'] for row in DictReader(source)
            if CLIP_NAME.fullmatch(row['effect_image']) and not any(baked.get(row['id'], {}).get('frames', ()))
        }
    for name in sorted(names):
        plain = Path('public/image') / name
        localized = plain.with_stem(f'{plain.stem}_ch')
        yield name, localized if not plain.stem.endswith('_ch') and (assets / localized).is_file() else plain


def story_sources():
    view = ROOT / 'app/client/src/view/image/quest/QuestStoryBGImage.as'
    for name in sorted(set(STORY_NAME.findall(view.read_text()))):
        yield name, Path('public/image/quest_story') / f'{name[:-4]}_ch.swf'
    yield 'quest_story_talk.swf', Path('data/image/quest_story/quest_story_talk.swf')
    yield 'op_hukidashi.swf', Path('data/image/game/opening/op_hukidashi.swf')


def package(assets, output):
    git = ['git', '-C', str(assets)]
    revision = check_output(git + ['rev-parse', 'HEAD'], text=True).strip()
    if revision != ASSET_REVISION:
        raise ValueError(f'Use the original asset checkout at {ASSET_REVISION}.')
    tracked = set(check_output(git + ['ls-files', '-z'], text=True).split('\0'))
    check_call(git + ['diff', '--quiet', revision, '--', 'public/image', 'data/image'])

    manifest = {'assetRepository': ASSET_REPOSITORY, 'assetRevision': revision, 'assetLicense': 'CC-BY-ND-4.0'}
    for directory, sources in (('story-clip', story_sources()), ('feat-clip', feat_sources(assets))):
        target = output / directory
        target.mkdir(parents=True, exist_ok=True)
        clips, missing = {}, {}
        for name, relative in sources:
            source = relative.as_posix()
            if source not in tracked:
                if (assets / relative).exists():
                    raise ValueError(f'Unexpected file outside the pinned asset revision: {source}')
                missing[name] = source
                continue
            data = (assets / relative).read_bytes()
            (target / name).write_bytes(data)
            clips[name] = {'source': source, 'sha256': sha256(data).hexdigest()}
        manifest[directory] = {'clips': clips, 'missing': missing}
    (output / 'story-and-feat-clip-sources.json').write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path, help='Pinned original asset checkout with public/ and data/')
    parser.add_argument('--out', type=Path, default=ROOT / 'source-login')
    args = parser.parse_args()
    package(args.assets, args.out)
