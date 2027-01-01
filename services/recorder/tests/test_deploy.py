"""What a real start of deploy/ taught (2026-12-31): faults that no unit of the programs shows."""
import base64
import re
import subprocess
from ipaddress import ip_address, ip_network
from pathlib import Path

import pytest

DEPLOY = Path(__file__).resolve().parents[1] / 'deploy'


def compose():
    return pytest.importorskip('yaml').safe_load((DEPLOY / 'docker-compose.yml').read_text())


def test_each_image_is_built_by_one_service_and_the_others_never_fetch_it():
    services = compose()['services']
    built = [s['image'] for s in services.values() if 'build' in s]
    assert len(built) == len(set(built)), 'parallel builds of one name can end in "already exists"'
    assert {n for n, s in services.items() if s['image'] == 'jewelos-recorder'} == {'ingest', 'worker', 'analysis', 'live'}
    assert all(s['pull_policy'] == 'never' for s in services.values() if s['image'] == 'jewelos-recorder')


def test_no_other_container_can_be_given_the_fixed_address():
    found = compose()
    pool = found['networks']['default']['ipam']['config'][0]
    for service in found['services'].values():
        fixed = ((service.get('networks') or {}).get('default') or {}).get('ipv4_address')
        if fixed:
            assert ip_address(fixed) in ip_network(pool['subnet']) and ip_address(fixed) not in ip_network(pool['ip_range'])


@pytest.mark.parametrize('name,answer,good', [
    ('RECORDER_DOMAIN', 'rec.example.com', True), ('RECORDER_DOMAIN', 'https://rec.example.com', False), ('RECORDER_DOMAIN', 'cd/opt/jewelos', False),
    ('RECORDER_ORIGINS', 'https://app.example.com,https://old.example.com', True), ('RECORDER_ORIGINS', 'http://app.example.com', False),
    ('RECORDER_ORIGINS', 'rec.example.com', False), ('RECORDER_ORIGINS', 'https://rec.example.com', False),
    ('RECORDER_EDGE_URL', 'https://x.supabase.co/functions/v1/recorder-ingest', True), ('RECORDER_EDGE_URL', 'rec.example.com', False),
    ('PROCESSOR_ENGINE', 'sarvam', True), ('PROCESSOR_ENGINE', 'yes', False), ('PROCESSOR_SARVAM_KEY', 'short', False), ('RECORDER_BUCKET', '', False),
])
def test_an_answer_to_another_question_is_refused(tmp_path, name, answer, good):
    script = (DEPLOY / 'setup.sh').read_text()
    functions = script[script.index('value() {'):script.index('ask() {')]
    (tmp_path / '.env').write_text('RECORDER_DOMAIN=rec.example.com\n')
    done = subprocess.run(['bash', '-c', functions + '\nvalid "$1" "$2"', 'bash', name, answer], cwd=tmp_path)
    assert (done.returncode == 0) is good


UNKNOWN = '{"error":{"code":"invalid_api_key_error","message":"Invalid API key"}} 403'
NOT_ALLOWED = '{"error":{"code":"forbidden_error","message":"Not allowed"}} 403'


def setup_functions(tmp_path, reply):
    """The functions of setup.sh, with a curl that writes down what it was given and answers like Sarvam."""
    (tmp_path / 'reply').write_text(reply)
    curl = tmp_path / 'curl'
    curl.write_text('#!/bin/bash\necho "$@" > args\ncat > header\ncat reply\n')
    curl.chmod(0o755)
    script = (DEPLOY / 'setup.sh').read_text()
    return 'set -euo pipefail\nagain=\nPATH="$PWD:$PATH"\n' + script[script.index('value() {'):script.index('[ ! -t 0 ]')]


@pytest.mark.parametrize('reply,good', [('{} 400', True), (UNKNOWN, False), (NOT_ALLOWED, True), ('{} 401', False), ('000', True)])
def test_the_key_is_tried_before_anything_is_built_and_stays_out_of_the_command_line(tmp_path, reply, good):
    functions = setup_functions(tmp_path, reply)
    (tmp_path / '.env').write_text('')
    key = 'a-key-that-is-not-real'
    done = subprocess.run(['bash', '-c', functions + '\nvalid PROCESSOR_SARVAM_KEY "$1" || { echo "$hint"; exit 1; }', 'bash', key], cwd=tmp_path, capture_output=True, text=True)
    assert (done.returncode == 0) is good and key not in done.stdout + done.stderr
    assert good or 'those begin with sk_. 22 characters arrived' in done.stdout
    assert key not in (tmp_path / 'args').read_text() and (tmp_path / 'header').read_text() == 'api-subscription-key: ' + key


@pytest.mark.parametrize('typed,reply,kept', [
    ('\n', UNKNOWN, 'the-saved-key-of-before'),                                    # Enter: the rest of the update goes on.
    ('\x1b[200~sk_a-new-key-pasted-by-hand\x1b[201~\n', '{} 400', 'sk_a-new-key-pasted-by-hand'),
])
def test_a_key_that_sarvam_does_not_know_never_holds_up_an_update(tmp_path, typed, reply, kept):
    functions = setup_functions(tmp_path, UNKNOWN)
    (tmp_path / '.env').write_text('PROCESSOR_SARVAM_KEY=the-saved-key-of-before\nRECORDER_WORKERS=2\n')
    # The saved key is refused first; the next answer of Sarvam is the one under test.
    work = functions.replace('read -r -s -p', 'cp next reply; read -r -s -p') + '\nask PROCESSOR_SARVAM_KEY "Sarvam API key" "" secret; echo went on'
    (tmp_path / 'next').write_text(reply)
    done = subprocess.run(['bash', '-c', work], cwd=tmp_path, input=typed, capture_output=True, text=True, timeout=20)
    assert done.returncode == 0 and done.stdout.rstrip().endswith('went on'), done.stdout + done.stderr
    assert sorted((tmp_path / '.env').read_text().split()) == ['PROCESSOR_SARVAM_KEY=' + kept, 'RECORDER_WORKERS=2']
    assert 'saved-key' not in done.stdout and 'pasted' not in done.stdout


def test_a_key_of_the_other_sarvam_product_is_named(tmp_path):
    functions = setup_functions(tmp_path, '{} 400')
    (tmp_path / '.env').write_text('')
    done = subprocess.run(['bash', '-c', functions + '\nvalid PROCESSOR_SARVAM_KEY sk_samvaad_not-a-real-key-at-all || echo "$hint"'], cwd=tmp_path, capture_output=True, text=True)
    assert 'Voice Agents' in done.stdout and not (tmp_path / 'args').exists()


def test_every_program_file_is_in_the_image():
    folder = DEPLOY.parent
    copied = (folder / 'Dockerfile').read_text()
    assert [f.name for f in folder.glob('*.py') if f' {f.name} ' not in copied] == []


def test_the_size_limit_is_the_same_at_every_door_and_fits_the_largest_chunk():
    from recorder import MAX_CHUNK, MAX_FRAME
    worst = len(base64.b64encode(b'\xff' * MAX_CHUNK).decode().replace('/', '\\/'))
    assert worst + 1000 < MAX_FRAME
    assert re.search(r'max_size (\d+)KB', (DEPLOY.parent / 'Caddyfile').read_text())[1] == str(MAX_FRAME // 1000)
    for place in (DEPLOY.parent / 'Dockerfile', DEPLOY / 'docker-compose.yml'):
        assert re.findall(r'"--ws-max-size", "(\d+)"', place.read_text()) == [str(MAX_FRAME)], place.name


@pytest.mark.parametrize('running,restarts', [('same', False), ('older', True)])
def test_an_updated_web_server_file_is_taken_over(tmp_path, running, restarts):
    script = (DEPLOY / 'setup.sh').read_text()
    line = next(l for l in script.splitlines() if 'cmp -s' in l)
    (tmp_path / 'deploy').mkdir()
    (tmp_path / 'Caddyfile').write_text('same')
    docker = tmp_path / 'docker'
    docker.write_text(f'#!/bin/bash\n[ "$2" = exec ] && printf {running}\n[ "$2" = restart ] && echo "$3" > ../restarted\ntrue\n')
    docker.chmod(0o755)
    subprocess.run(['bash', '-euo', 'pipefail', '-c', 'PATH="$PWD/..:$PATH"\n' + line], cwd=tmp_path / 'deploy', check=True)
    assert (tmp_path / 'restarted').exists() is restarts


def soniox_functions(tmp_path, india, america):
    """setup.sh with a curl that answers for each region, and the part that asks about live text."""
    curl = tmp_path / 'curl'
    curl.write_text(f'#!/bin/bash\necho "$@" >> args\ncat > header\ncase "$*" in *api.in.soniox.com*) printf {india};; *) printf {america};; esac\n')
    curl.chmod(0o755)
    script = (DEPLOY / 'setup.sh').read_text()
    return ('set -euo pipefail\nagain=${1:-}\nunused=\nPATH="$PWD:$PATH"\n' + script[script.index('value() {'):script.index('[ ! -t 0 ]')]
            + script[script.index('[ "$again" != live ]'):script.index('[ -n "$(value RECORDER_GPU_TOKEN)" ]')] + 'echo "checker $checker"\n')


@pytest.mark.parametrize('typed,india,america,expect', [
    ('\n', 200, 401, {'RECORDER_LIVE_ENGINE': 'sarvam', 'COMPOSE_PROFILES': 'cloud,live'}),
    ('off\n', 200, 401, {'RECORDER_LIVE_ENGINE': 'off', 'COMPOSE_PROFILES': 'cloud'}),
    ('soniox\na-key-that-is-not-real\n', 200, 401, {'RECORDER_LIVE_ENGINE': 'soniox', 'RECORDER_SONIOX_HOST': 'stt-rt.in.soniox.com', 'PROCESSOR_SONIOX_KEY': 'a-key-that-is-not-real'}),
    # A key of another country is used only after a clear yes.
    ('soniox\na-key-that-is-not-real\n\n', 401, 200, {'RECORDER_LIVE_ENGINE': 'sarvam', 'PROCESSOR_SONIOX_KEY': ''}),
    ('soniox\na-key-that-is-not-real\nyes\n', 401, 200, {'RECORDER_LIVE_ENGINE': 'soniox', 'RECORDER_SONIOX_HOST': 'stt-rt.soniox.com'}),
])
def test_the_live_text_is_chosen_once_and_audio_never_leaves_india_by_accident(tmp_path, typed, india, america, expect):
    (tmp_path / '.env').write_text('COMPOSE_PROFILES=cloud\nPROCESSOR_SARVAM_KEY=sk_a-saved-key-of-before\n')
    work = soniox_functions(tmp_path, india, america).replace('known_to_sarvam "$2"', 'true')
    done = subprocess.run(['bash', '-c', work], cwd=tmp_path, input=typed, capture_output=True, text=True, timeout=20)
    assert done.returncode == 0, done.stdout + done.stderr
    kept = dict(line.split('=', 1) for line in (tmp_path / '.env').read_text().splitlines())
    assert {name: kept.get(name) for name in expect} == expect
    assert ('checker analysis' in done.stdout) is (expect['RECORDER_LIVE_ENGINE'] == 'off') and 'not-real' not in done.stdout + done.stderr
    assert not (tmp_path / 'args').exists() or 'not-real' not in (tmp_path / 'args').read_text()
    # The next update asks nothing again; "setup.sh live" does.
    done = subprocess.run(['bash', '-c', work], cwd=tmp_path, input='', capture_output=True, text=True, timeout=20)
    assert done.returncode == 0, done.stdout + done.stderr
    done = subprocess.run(['bash', '-c', work, 'bash', 'live'], cwd=tmp_path, input='off\n', capture_output=True, text=True, timeout=20)
    assert done.returncode == 0 and 'RECORDER_LIVE_ENGINE=off' in (tmp_path / '.env').read_text()


def test_only_the_services_that_turn_speech_into_text_get_their_keys():
    services = compose()['services']
    for name, service in services.items():
        given = service.get('environment') or {}
        for key in ('PROCESSOR_SARVAM_KEY', 'PROCESSOR_SONIOX_KEY'):
            if service['image'] == 'jewelos-recorder' and name != 'live':
                assert given[key] == '', f'{name} {key}'
    assert services['live']['environment']['PROCESSOR_SONIOX_KEY'].startswith('${') and services['live']['profiles'] == ['live'] and 'ports' not in services['live']
