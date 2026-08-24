import json
import os
import re
import sys
import warnings
from datetime import datetime, timezone
from pathlib import Path

import niquests
from lxml import html

URL = 'https://www.bis.gov/regulations/ear/744#supplement-4-744'
OUTPUT_JSON = Path('data.json')
KEYWORDS = (
    'university',
    'institute of science and technology',
    'institute of technology',
    'academy',
    'college',
)


def normalize_text(text: str) -> str:
    return re.sub(r'\s+', ' ', text).strip()


def text_content(node) -> str:
    return normalize_text(' '.join(node.xpath('.//text()')))


def _is_safe_href(href: str) -> bool:
    return (
        href.startswith('http://')
        or href.startswith('https://')
        or href.startswith('/')
    )


def _normalize_href(href: str) -> str:
    if href.startswith('/'):
        return 'https://www.bis.gov' + href
    return href


def extract_html(node) -> str:
    """Return HTML, preserving only <a> tags (with safe hrefs), text unescaped."""
    if not isinstance(node.tag, str):
        return ''

    if node.tag == 'a':
        href = node.get('href', '')
        text = text_content(node)
        if _is_safe_href(href) and text:
            return (
                f'<a href="{_normalize_href(href)}" '
                f'target="_blank" rel="noopener noreferrer">{text}</a>'
            )
        return text

    parts: list[str] = []
    if node.text:
        parts.append(normalize_text(node.text))
    for child in node:
        parts.append(extract_html(child))
        if child.tail:
            parts.append(normalize_text(child.tail))
    return ''.join(parts)


CITATION_RE = re.compile(r'§\s*(\d+)\.(\d+)(?:\([^)]*\))*')


def _citation_repl(match: re.Match) -> str:
    part, number = match.group(1), match.group(2)
    label = match.group(0)
    href = f'https://www.bis.gov/regulations/ear/{part}#section-{part}.{number}'
    return (
        f'<a href="{href}" '
        f'target="_blank" rel="noopener noreferrer">{label}</a>'
    )


def linkify_citations(html: str) -> str:
    """Turn statutory citations like '§ 744.3(d)' into BIS links (text only)."""
    return CITATION_RE.sub(_citation_repl, html)


def extract_name(raw: str) -> str:
    name = re.split(r';', raw, maxsplit=1)[0]
    name = re.split(r',\s*a\.k\.a\.?,?', name, maxsplit=1, flags=re.IGNORECASE)[0]
    name = re.split(
        r',\s+(?=(?:No\.|Room\b|Building\b|\d|[A-Z][a-z]+ District|University City|East Campus|West Campus|South Campus|North Campus))',
        name,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0]
    return name.strip(' .,')


def is_candidate(raw: str) -> bool:
    lower = raw.lower()
    return 'china' in lower and any(keyword in lower for keyword in KEYWORDS)


def fetch_page() -> str:
    warnings.filterwarnings(
        'ignore', message='Unverified HTTPS request'
    )  # https://community.cloudflare.com/t/cloudflare-ssl-trust-chain-ends-with-invalid-root-ca-aaa-cerificate-services/843576
    session = niquests.Session()
    session.trust_env = False
    response = session.get(
        URL,
        verify=False,
    )
    response.raise_for_status()
    return response.text


def load_page_source() -> str:
    if len(sys.argv) > 1 and os.path.isfile(sys.argv[1]):
        return Path(sys.argv[1]).read_text(encoding='utf-8')
    return fetch_page()


def parse_entries(page_html: str) -> list[dict[str, str]]:
    doc = html.fromstring(page_html)
    supplement = doc.get_element_by_id('Supplement-No.-4-to-Part-744')

    license_map: dict[str, dict[str, str]] = {}
    current_country = ''
    for row in supplement.xpath('.//tr[td]'):
        cells = row.xpath('./td')
        if len(cells) < 4:
            continue

        country = text_content(cells[0])
        if country:
            current_country = country
        if not current_country.upper().startswith('CHINA'):
            continue

        raw = text_content(cells[1])
        if not raw or not is_candidate(raw):
            continue

        name = extract_name(raw)
        if 'south africa' in name.lower():
            continue
        if not any(keyword in name.lower() for keyword in KEYWORDS):
            continue

        if name not in license_map:
            license_html = (
                linkify_citations(extract_html(cells[3])) if len(cells) > 3 else ''
            )
            if license_html:
                license_map[name] = license_html

    entries: list[dict[str, str]] = []

    for item in supplement.xpath('.//li'):
        raw = text_content(item)
        if not raw or not is_candidate(raw):
            continue
        name = extract_name(raw)
        if any(keyword in name.lower() for keyword in KEYWORDS):
            entries.append(
                {
                    'name': name,
                    'raw': linkify_citations(extract_html(item)),
                    'licenseReviewPolicyHtml': license_map.get(name, ''),
                }
            )

    current_country = ''
    for row in supplement.xpath('.//tr[td]'):
        cells = row.xpath('./td')
        if len(cells) < 2:
            continue

        country = text_content(cells[0])
        if country:
            current_country = country
        if not current_country.upper().startswith('CHINA'):
            continue

        raw = text_content(cells[1])
        if not raw or not is_candidate(raw):
            continue

        name = extract_name(raw)
        if 'south africa' in name.lower():
            continue
        if any(keyword in name.lower() for keyword in KEYWORDS):
            entries.append(
                {
                    'name': name,
                    'raw': linkify_citations(extract_html(cells[1])),
                    'licenseReviewPolicyHtml': license_map.get(name, ''),
                }
            )

    deduped: dict[str, dict[str, str]] = {}
    for entry in entries:
        deduped.setdefault(entry['name'], entry)

    return sorted(deduped.values(), key=lambda entry: entry['name'].casefold())


def load_existing_payload() -> dict[str, object] | None:
    if not OUTPUT_JSON.exists():
        return None

    existing = json.loads(OUTPUT_JSON.read_text(encoding='utf-8'))
    if isinstance(existing, list):
        return {'generatedAt': None, 'entries': existing}
    if isinstance(existing, dict):
        return {
            'generatedAt': existing.get('generatedAt'),
            'entries': existing.get('entries', []),
        }
    return None


def main() -> None:
    page_html = load_page_source()
    data = parse_entries(page_html)
    existing = load_existing_payload()
    generated_at = datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')

    if existing and existing.get('entries') == data and existing.get('generatedAt'):
        generated_at = str(existing['generatedAt'])

    payload = {
        'generatedAt': generated_at,
        'entries': data,
    }
    OUTPUT_JSON.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(f'Wrote {len(data)} entries to {OUTPUT_JSON}')


if __name__ == '__main__':
    main()
