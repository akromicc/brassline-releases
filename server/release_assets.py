"""Verify six full packages, or resume publishing them and any signed patches.

  python server/release_assets.py --version 0.9.6 --mac-version 0.9.7 --verify-only
  python server/release_assets.py --version X.Y.Z --publish
  python server/release_assets.py --version X.Y.Z --notes-only

Run one publisher at a time. Re-run with the same build directory after a
network failure. Only the rolling, signed patch manifests may change in place.
"""
import argparse
import base64
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

# Also installed standalone in the public release workflow.
ROOT = Path(__file__).resolve().parents[1]
REPO = "akromicc/brassline-releases"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

API = f"repos/{REPO}/releases"
BUILDS = ROOT / "builds"
NOTES_START = "<!-- brassline-release-notes -->"
NOTES_END = "<!-- /brassline-release-notes -->"
MAC_NOTICE = "Linux x86-64 y macOS universal. Aplicación sin notarizar por Apple."
APK_NOTICE = ("APK Comunidad firmada para Android ARM64. Instala sobre la versión "
              "Comunidad anterior para conservar tus perfiles.")
CHUNK = 4 * 1024 * 1024
VERSION = r"(?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2}"


def version(value):
    require(isinstance(value, str) and re.fullmatch(VERSION, value), f"Invalid version: {value}")
    return tuple(map(int, value.split(".")))


@dataclass(frozen=True)
class RemoteAsset:
    name: str
    size: int
    asset_id: int


@dataclass
class Release:
    tag: str
    title: str
    notes: str
    files: dict[Path | RemoteAsset, str] = field(default_factory=dict)
    manifests: dict[Path, str] = field(default_factory=dict)
    stable: bool = False


def changelog(ver, root=None):
    records = json.loads(((root or ROOT) / "data/release_notes.json").read_text(encoding="utf-8"))
    matches = [record for record in records if record["version"] == ver]
    require(len(matches) == 1, f"Expected one release_notes.json entry for {ver}")
    return format_notes(ver, matches[0])


def format_notes(ver, record):
    paragraphs = [NOTES_START, f"## {record['title']} · {ver} · {record['date']}", record["summary"]]
    for section in record["sections"]:
        paragraphs.append(f"### {section['title']}")
        paragraphs.append("\n".join("- " + change for change in section["changes"]))
    paragraphs += ["[Historial de versiones de Brassline](https://brassline.asteby.com/version.html)",
                   NOTES_END]
    return "\n\n".join(paragraphs)


def with_notes(body, block):
    """Replace only the generated block, retaining installation and support notes."""
    if NOTES_START in body or NOTES_END in body:
        before, _, tail = body.partition(NOTES_START)
        _, end, after = tail.partition(NOTES_END)
        require(end and body.count(NOTES_START) == body.count(NOTES_END) == 1,
                "Ambiguous release notes markers")
        return before + block + after
    return (body.rstrip() + "\n\n" if body.strip() else "") + block


def notes_only(ver):
    version(ver)
    block = changelog(ver)
    index = releases()
    updates = {}
    tag = "v" + ver
    for channel in (tag + "-desktop", tag + "-community", tag):
        if channel not in index:
            continue
        remote = index[channel]
        body = remote.get("body") or ""
        if channel == tag:
            name = f"Brassline-Windows-{tag}-Setup.exe"
            installer = assets(remote).get(name)
            if installer and name not in body:
                url = f"https://github.com/{REPO}/releases/download/{tag}/{name}"
                link = f"[Instalador para Windows x86-64]({url})"
                sha = installer.get("digest") or ""
                if re.fullmatch(r"sha256:[0-9a-f]{64}", sha):
                    link += f"\n\nSHA-256: `{sha[7:]}`"
                body = (link + "\n\n" + body).rstrip()
        elif channel.endswith("-desktop") and "notariz" not in body.lower():
            body = (MAC_NOTICE + "\n\n" + body).rstrip()
        elif channel.endswith("-community") and "arm64" not in body.lower():
            body = (APK_NOTICE + "\n\n" + body).rstrip()
        updates[channel] = with_notes(body, block)
    require(updates, f"No full releases for {ver}")
    for channel, text in updates.items():
        if text != index[channel].get("body"):
            gh("release", "edit", channel, "--repo", REPO, "--notes-file", "-", stdin=text.encode())
            print(f"Updated notes: {channel}")


def full_releases(ver, mac_version=None, *, desktop_only=False, builds=None, desktop_revision=None):
    tag = "v" + ver
    desktop = (builds or BUILDS) / "desktop"
    win = desktop / f"Brassline-Windows-{tag}-Setup.exe"
    apk = (builds or BUILDS) / f"Brassline-Android-Comunidad-arm64-{tag}.apk"
    extras = [desktop / f"Brassline-Linux-{tag}.tar.gz", desktop / f"brassline_{ver}_amd64.deb",
              desktop / f"brassline-{ver}-1.x86_64.rpm", desktop / f"Brassline-macOS-{tag}.zip"]

    index = None
    if desktop_revision:
        require(not mac_version and re.fullmatch(r"[0-9a-f]{40}", desktop_revision),
                "Expected an exact desktop revision")
        index = releases()

    def checked(paths, sidecar, channel=None):
        if channel and index is not None:
            return verified_desktop(index.get(channel), desktop_revision, paths, sidecar)
        files = {}
        for path in paths:
            require(path.is_file() and path.stat().st_size, f"Missing or empty package: {path}")
            files[path] = digest(path)
        expected = "".join(f"{sha}  {path.name}\n" for path, sha in files.items()).encode("ascii")
        require(sidecar.read_bytes() == expected, f"SHA-256 mismatch: {sidecar}")
        files[sidecar] = hashlib.sha256(expected).hexdigest()
        return files

    if mac_version:
        require(version(mac_version) > version(ver), "Expected newer macOS standalone build")
        extras.pop()
        mac = desktop / f"Brassline-macOS-v{mac_version}.zip"
        yield Release("v"+mac_version+"-macos", "Brassline macOS", MAC_NOTICE,
                      checked([mac], mac.with_name(mac.name+".sha256")))
    yield Release(tag + "-desktop", f"Brassline {tag} · Linux y macOS", MAC_NOTICE,
                  checked(extras, desktop / "SHA256SUMS-desktop.txt", tag + "-desktop"))
    if not desktop_only:
        yield Release(tag + "-community", f"Brassline Comunidad {ver} · Android ARM64", APK_NOTICE,
                      checked([apk], apk.with_name(apk.name + ".sha256")))
    files = checked([win], win.with_name(win.name + ".sha256"), tag)
    win_sha = next(sha for path, sha in files.items() if path.name == win.name)
    url = f"https://github.com/{REPO}/releases/download/{tag}/{win.name}"
    yield Release(tag, f"Brassline {tag}",
                  f"[Instalador para Windows x86-64]({url})\n\nSHA-256: `{win_sha}`",
                  files, stable=True)


def signed_payload(raw, base, platform):
    # Use only the public verification key embedded in the client.
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    require(0 < len(raw) <= 8192, "Invalid manifest length")
    envelope = json.loads(raw)
    data = base64.b64decode(envelope["payload"], validate=True)
    signature = base64.b64decode(envelope["signature"], validate=True)
    pem = (ROOT / "scripts/patch_public.gd").read_bytes().split(b'"""')[1]
    try:
        serialization.load_pem_public_key(pem).verify(signature, data, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature as exc:
        raise RuntimeError(f"Invalid patch signature: {platform}") from exc
    payload = json.loads(data)
    require(payload["base"] == base and payload["platform"] == platform
            and version(payload["version"]) > version(base), "Wrong patch base, platform or version")
    return payload


def collect_packages(ver, platform, checksum, objects):
    from patch_packages import INDEX_LIMIT, PACK_LIMIT, TOTAL_LIMIT
    catalog = BUILDS / "patches/catalogs" / ver / platform
    require(0 < catalog.stat().st_size <= INDEX_LIMIT and digest(catalog) == checksum,
            f"Invalid signed package catalog: {platform}")
    data = json.loads(catalog.read_bytes())
    require(data["format"] == 1 and data["version"] == ver and data["platform"] == platform,
            f"Wrong package catalog: {catalog}")
    total = 0
    for package in data["packages"]:
        size = package["size"]
        total += size
        require(0 < size <= PACK_LIMIT and total <= TOTAL_LIMIT
                and len(package["chunks"]) == (size + CHUNK-1)//CHUNK, f"Invalid package: {catalog}")
        pack = hashlib.sha256()
        for i, sha in enumerate(package["chunks"]):
            require(re.fullmatch("[a-f0-9]{64}", sha), "Invalid object hash")
            path = BUILDS / "patches/objects" / sha
            require(path.stat().st_size == min(CHUNK, size - i*CHUNK), f"Wrong size: {path}")
            block = path.read_bytes()
            require(hashlib.sha256(block).hexdigest() == sha, f"SHA-256 mismatch: {path}")
            pack.update(block)
            tag = "packs-" + sha[0]
            release = objects.setdefault(tag, Release(tag, "Brassline · Contenido " + sha[0],
                                                       "Recursos compartidos del juego."))
            release.files[path] = sha
        require(pack.hexdigest() == package["sha256"], f"Package SHA-256 mismatch: {catalog}")


def patch_releases(ver):
    objects, channels, seen = {}, [], {}
    for folder in sorted((BUILDS / "patches").glob(f"patches-v*/{ver}")):
        tag = folder.parent.name
        base = tag.removeprefix("patches-v")
        release = Release(tag, f"Brassline · Parches automáticos para la base {base}",
                          "El juego descarga estos parches y los activa al volver a abrirlo.")
        for path in sorted(folder.glob("*.json")):
            require(path.stem in ("Windows", "Linux", "Android"), f"Unknown manifest: {path}")
            raw = path.read_bytes()
            payload = signed_payload(raw, base, path.stem)
            if "catalog" in payload:
                identity = (payload["sha256"], payload["catalog"], payload["revision"])
                if path.stem not in seen:
                    collect_packages(ver, path.stem, payload["catalog"], objects)
                    seen[path.stem] = identity
                require(seen[path.stem] == identity, f"Inconsistent patch for {path.stem}")
            size = payload["size"]
            chunks = payload["chunks"]
            require(payload["version"] == ver and 0 < size <= 64 * 1024 * 1024
                    and len(chunks) == (size + CHUNK - 1) // CHUNK, f"Invalid patch: {path}")
            pack = hashlib.sha256()
            for index, sha in enumerate(chunks):
                part = folder / f"{path.stem}-{ver}-{index}.bin"
                require(part.stat().st_size == min(CHUNK, size - index * CHUNK), f"Wrong size: {part}")
                block = part.read_bytes()
                require(hashlib.sha256(block).hexdigest() == sha, f"SHA-256 mismatch: {part}")
                pack.update(block)
                release.files[part] = sha
            require(pack.hexdigest() == payload["sha256"], f"Patch SHA-256 mismatch: {path}")
            release.manifests[path] = hashlib.sha256(raw).hexdigest()
        require(release.manifests and set(folder.glob("*.bin")) == set(release.files),
                f"Missing manifests or unreferenced chunks in {folder}")
        channels.append(release)
    yield from objects.values()
    yield from channels


def gh(*args, stdin=None):
    return subprocess.run(["gh", *args], input=stdin, check=True, stdout=subprocess.PIPE, timeout=3600,
                          stderr=subprocess.PIPE if os.environ.get("GITHUB_ACTIONS") else None,
                          env=dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1")).stdout


def pages(endpoint):
    raw = gh("api", endpoint + "?per_page=100", "--paginate", "--slurp")
    return (row for page in json.loads(raw) for row in page)


def releases():
    result = {}
    for row in pages(API):
        tag = row["tag_name"]
        require(tag not in result, f"Duplicate GitHub release: {tag}")
        result[tag] = row
    return result


def assets(remote):
    # The release list itself can omit assets with a pending upload.
    return {a["name"]: a for a in pages(f"{API}/{remote['id']}/assets")}


def verified_desktop(record, revision, paths, sidecar):
    # GitHub computes the digest of each uploaded package. Compare it with
    # the builder's independent check file, downloading only that small file.
    require(record and f"<!-- desktop:{revision} -->" in (record.get("body") or ""),
            f"Waiting for VPS desktop build {revision}")
    current = assets(record)
    require(set(current) == {p.name for p in [*paths, sidecar]},
            f"Incomplete or unexpected desktop files: {record['tag_name']}")
    files = {}
    for path in [*paths, sidecar]:
        item = current[path.name]
        sha = item.get("digest") or ""
        require(item["state"] == "uploaded" and item["size"] > 0
                and re.fullmatch("sha256:[0-9a-f]{64}", sha), f"Unverified package: {path.name}")
        files[RemoteAsset(path.name, item["size"], item["id"])] = sha[7:]
    check = current[sidecar.name]
    expected = "".join(f"{current[p.name]['digest'][7:]}  {p.name}\n" for p in paths).encode("ascii")
    require(check["size"] == len(expected) and check["digest"] == "sha256:" + hashlib.sha256(expected).hexdigest(),
            f"Remote SHA-256 mismatch: {sidecar.name}")
    raw = gh("api", f"{API}/assets/{check['id']}", "-H", "Accept: application/octet-stream")
    require(raw == expected, f"Changed desktop checksums: {sidecar.name}")
    return files


def matches(asset, path, sha):
    if isinstance(path, RemoteAsset):
        if asset["id"] != path.asset_id:
            return False
        size = path.size
    else:
        size = path.stat().st_size
    return (asset["state"] == "uploaded" and asset["size"] == size
            and asset.get("digest") == "sha256:" + sha)


def check_existing(release, remote, ver, *, current=None, retry_empty=False):
    """Preflight immutable files, rejecting conflicts before any write."""
    require(remote["prerelease"] != release.stable, f"Wrong release channel: {release.tag}")
    if current is None:
        current = assets(remote)
    expected = release.files | release.manifests
    if remote["draft"]:
        unexpected = set(current) - {p.name for p in expected}
        require(not unexpected, f"Unexpected assets in draft {release.tag}: {unexpected}")
    for path, sha in expected.items():
        existing = current.get(path.name)
        if not existing or matches(existing, path, sha):
            continue
        if retry_empty and existing["state"] == "starter" and existing["size"] == 0:
            continue
        require(existing["state"] == "uploaded", f"Pending upload: {path.name}. Retry once finished.")
        require(path in release.manifests, f"Refusing to replace {release.tag}/{path.name}")
        require(0 < existing["size"] <= 8192, "Invalid remote manifest size")
        previous = gh("api", f"{API}/assets/{existing['id']}", "-H", "Accept: application/octet-stream")
        require(existing["digest"] == "sha256:" + hashlib.sha256(previous).hexdigest(),
                f"Remote manifest changed: {path.name}")
        old = signed_payload(previous, release.tag.removeprefix("patches-v"), path.stem)
        require(version(old["version"]) < version(ver), f"Refusing to regress or rewrite {path.name}")
    return current


def ensure_uploaded(release, remote, files):
    current = assets(remote)
    for path, sha in files.items():
        require(path.name in current and matches(current[path.name], path, sha),
                f"Missing, pending or wrong SHA-256: {release.tag}/{path.name}")


def upload(release, remote, ver, group, *, checked=None):
    current = check_existing(release, remote, ver) if checked is None else checked
    batches = {False: [], True: []}
    for path, sha in group.items():
        existing = current.get(path.name)
        if existing and matches(existing, path, sha):
            continue
        if checked is not None and existing and existing["state"] == "starter" and existing["size"] == 0:
            # GitHub can leave a zero-byte placeholder after an interrupted upload.
            # Never delete a completed asset to retry an immutable upload.
            gh("api", f"{API}/assets/{int(existing['id'])}", "-X", "DELETE")
            existing = None
        if existing:
            require(path in release.manifests, f"Immutable: {path.name}")
        require(digest(path) == sha, f"Local file changed: {path}")
        print(f"Uploading {release.tag}/{path.name}", flush=True)
        batches[bool(existing)].append(str(path))
    # Resolve the release once per batch on Actions. Keep the PC's single-file
    # requests. The runner checks the complete inventory in the next pass.
    width = 50 if checked is not None else 1
    for replace, paths in batches.items():
        options = ["--clobber"] if replace else []
        for start in range(0, len(paths), width):
            gh("release", "upload", release.tag, *paths[start:start+width], "--repo", REPO, *options)
    if checked is None or release.manifests is group:
        ensure_uploaded(release, remote, group)


def check_stable(index, ver):
    for tag, row in index.items():
        if not row["draft"] and not row["prerelease"] and re.fullmatch("v" + VERSION, tag):
            require(version(tag[1:]) <= version(ver), f"Newer stable release already exists: {tag}")


def stage_files(plan, ver, *, revision=None, root=None, public_plan=None, block=None):
    block = block or changelog(ver, root)
    marker = f"<!-- brassline-plan:{public_plan} -->" if public_plan else f"<!-- desktop:{revision} -->"
    index = releases()
    checked = {}
    check_stable(index, ver)
    for release in plan:
        if any(isinstance(path, RemoteAsset) for path in release.files):
            require(release.tag in index, f"Missing VPS release: {release.tag}")
            ensure_uploaded(release, index[release.tag], release.files)
        if release.tag in index:
            if (revision or public_plan) and not (release.manifests or release.tag.startswith("packs-")):
                remote = index[release.tag]
                require(remote["draft"] and marker in (remote.get("body") or ""),
                        f"Unexpected desktop draft: {release.tag}")
            checked[release.tag] = check_existing(release, index[release.tag], ver, retry_empty=bool(public_plan))
    for release in plan:
        if release.tag not in index:
            flags = [] if release.stable else ["--prerelease"]
            notes = release.notes if release.manifests or release.tag.startswith("packs-") else with_notes(release.notes, block)
            if revision or public_plan:
                notes += "\n\n" + marker
            if public_plan:
                payload = dict(tag_name=release.tag, name=release.title, body=notes, draft=True,
                               prerelease=not release.stable, make_latest="false")
                created = json.loads(gh("api", API, "--method", "POST", "--input", "-",
                                        stdin=json.dumps(payload).encode()))
                require(created["tag_name"] == release.tag and created["draft"], "Unexpected new release")
                index[release.tag] = created
                checked[release.tag] = {}
            else:
                gh("release", "create", release.tag, "--repo", REPO, "--draft", "--latest=false",
                   "--title", release.title, "--notes-file", "-", *flags, stdin=notes.encode())
            # Creation can finish before the release list reflects the new draft.
            # Retry only the read. A second create could produce a duplicate.
            for delay in (() if public_plan else (0, 2, 4, 8, 16, 30)):
                if delay:
                    time.sleep(delay)
                index = releases()
                if release.tag in index:
                    break
            require(release.tag in index, f"Waiting for GitHub to list the draft {release.tag}")
            require(index[release.tag]["draft"], f"Expected draft for {release.tag}")
        if not any(isinstance(path, RemoteAsset) for path in release.files):
            upload(release, index[release.tag], ver, release.files,
                   checked=checked[release.tag] if public_plan else None)
    return index


def publish(plan, ver):
    index = stage_files(plan, ver)
    promote(plan, ver, index)


def promote(plan, ver, index, *, checked=None):
    # A draft is invisible at the immutable client URL. Make objects readable
    # before any existing channel starts offering its new core.
    for release in plan:
        if release.tag.startswith("packs-") and index[release.tag]["draft"]:
            gh("release", "edit", release.tag, "--repo", REPO, "--draft=false", "--prerelease", "--latest=false")
    # No rolling manifest can advance until every package and block is on GitHub.
    for release in plan:
        if release.manifests:
            upload(release, index[release.tag], ver, release.manifests,
                   checked=checked[release.tag] if checked is not None else None)
    index = releases()
    check_stable(index, ver)
    for release in plan:
        remote = index[release.tag]
        ensure_uploaded(release, remote, release.files | release.manifests)
        if remote["draft"]:
            flags = ["--latest"] if release.stable else ["--prerelease", "--latest=false"]
            gh("release", "edit", release.tag, "--repo", REPO, "--draft=false", *flags)
        elif release.stable and gh("api", API + "/latest", "--jq", ".tag_name").decode().strip() != release.tag:
            gh("release", "edit", release.tag, "--repo", REPO, "--latest")


def run(ver, write=False, mac_version=None, desktop_revision=None):
    version(ver)
    require(not (mac_version and write), "Split versions are for verification only")
    plan = list(full_releases(ver, mac_version, desktop_revision=desktop_revision))
    if write:
        plan = [*plan[:-1], *patch_releases(ver), plan[-1]]
        publish(plan, ver)
    index = releases()
    errors = []
    for release in plan:
        remote = index.get(release.tag)
        try:
            require(remote, f"Missing release: {release.tag}")
            if remote["draft"]:
                errors.append(f"Still a draft: {release.tag}")
            require(remote["prerelease"] != release.stable, f"Wrong channel: {release.tag}")
            current = assets(remote)
            for path, sha in (release.files | release.manifests).items():
                if path.name in current and matches(current[path.name], path, sha):
                    print(f"SHA-256 OK: {release.tag}/{path.name}")
                else:
                    errors.append(f"Missing, pending or wrong SHA-256: {release.tag}/{path.name}")
        except RuntimeError as exc:
            errors.append(str(exc))
    require(not errors, "\n".join(errors))
    if write:
        latest = gh("api", API + "/latest", "--jq", ".tag_name").decode().strip()
        require(latest == "v" + ver, f"Unexpected latest release: {latest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True, metavar="X.Y.Z")
    parser.add_argument("--mac-version", help="Check a newer standalone macOS package")
    parser.add_argument("--desktop-revision", help="Verify VPS desktop artifacts by exact private tag commit")
    parser.add_argument("--work", type=Path, help="Isolated build tree for the Windows release worker")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--verify-only", action="store_true", help="Read-only check of all six full packages")
    mode.add_argument("--publish", action="store_true", help="Resume uploads, including signed patches")
    mode.add_argument("--notes-only", action="store_true", help="Update release descriptions only")
    args = parser.parse_args()
    if args.work:
        ROOT = args.work.resolve(strict=True)
        BUILDS = ROOT / "builds"
    if args.mac_version and not args.verify_only:
        parser.error("--mac-version requires --verify-only")
    try:
        if args.notes_only:
            notes_only(args.version)
        else:
            run(args.version, args.publish, args.mac_version, args.desktop_revision)
    except (RuntimeError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Release check failed: {exc}\n")
