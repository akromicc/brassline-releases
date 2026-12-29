"""Public release worker. Install with release_assets.py and the public patch key."""
from concurrent.futures import ThreadPoolExecutor
import datetime
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import release_assets as gh
from release_assets import require

HOST = "brassline.asteby.com"
PREFIX = f"https://{HOST}/_release/"
BRANCH = "brassline-orders"
REF = "refs/heads/"+BRANCH
PLATFORMS = ("Windows", "Linux", "Android")
MAX_REQUEST = 2 * 1024**2


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def identity(plan):
    return hashlib.sha256(encode(plan)).hexdigest()


def git(repo, *args, data=None):
    return subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Brassline",
        "-c", "user.email=release@users.noreply.github.com", *args], cwd=repo, input=data,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=90).stdout.strip()


def commit(repo, parent, files):
    # Construct the next tree without checking out or executing branch contents.
    git(repo, "read-tree", parent)
    for path, value in files.items():
        blob = git(repo, "hash-object", "-w", "--stdin", data=encode(value)).decode()
        git(repo, "update-index", "--add", "--cacheinfo", "100644", blob, path)
    tree = git(repo, "write-tree").decode()
    return git(repo, "commit-tree", tree, "-p", parent, "-m", "Brassline release queue").decode()


def full_names(ver):
    tag = "v"+ver
    win = f"Brassline-Windows-{tag}-Setup.exe"
    apk = f"Brassline-Android-Comunidad-arm64-{tag}.apk"
    return {
        tag+"-desktop": {f"Brassline-Linux-{tag}.tar.gz", f"brassline_{ver}_amd64.deb",
                        f"brassline-{ver}-1.x86_64.rpm", f"Brassline-macOS-{tag}.zip", "SHA256SUMS-desktop.txt"},
        tag+"-community": {apk, apk+".sha256"}, tag: {win, win+".sha256"},
    }


def validate(plan):
    require(type(plan) is dict and set(plan) == {"version", "note", "files"}, "Invalid plan")
    ver, note, files = plan["version"], plan["note"], plan["files"]
    target = gh.version(ver)
    require(set(note) == {"title", "date", "summary", "version", "sections"} and note["version"] == ver
            and datetime.date.fromisoformat(note["date"]).isoformat() == note["date"]
            and type(note["sections"]) is list and note["sections"] and len(encode(note)) <= 8192, "Invalid notes")
    lines = [note["title"], note["summary"]]
    for section in note["sections"]:
        require(set(section) == {"title", "changes"} and type(section["changes"]) is list
                and section["changes"], "Invalid section")
        lines.extend([section["title"], *section["changes"]])
    require(all(type(line) is str and 0 < len(line.strip()) <= len(line) <= 400 and line.isprintable()
                and not re.search(r"[<>]|https?://", line, re.I) for line in lines), "Invalid public text")
    require(type(files) is list and 0 < len(files) <= 6000 and len(encode(plan)) <= MAX_REQUEST, "Bad inventory")
    full = full_names(ver)
    groups = {}
    sizes = {}
    for row in files:
        require(set(row) == {"tag", "name", "size", "sha256", "url"}, "Unexpected file fields")
        tag, name, size, sha = (row[k] for k in ("tag", "name", "size", "sha256"))
        require(re.fullmatch("[0-9a-f]{64}", sha) and row["url"] == PREFIX+sha
                and type(size) is int and 0 < size < 2**31 and sizes.setdefault(sha, size) == size,
                "Invalid source or size")
        if tag in full:
            require(name in full[tag], "Wrong installer")
        elif tag == "packs-"+sha[0]:
            require(name == sha and size <= gh.CHUNK, "Wrong object")
        else:
            require(tag.startswith("patches-v") and gh.version(tag[9:]) < target, "Wrong patch channel")
            require((name in {p+".json" for p in PLATFORMS} and size <= 8192)
                    or (re.fullmatch(r"(Windows|Linux|Android)-"+re.escape(ver)+r"-(?:[0-9]|1[0-5])\.bin", name)
                        and size <= gh.CHUNK), "Invalid patch")
        group = groups.setdefault(tag, {})
        require(name not in group, "Duplicate file")
        group[name] = row
    require(sum(sizes.values()) <= 10 * 1024**3, "Inventory too large")
    for tag, names in full.items():
        require(set(groups.get(tag, {})) == names, "Incomplete installers")
    channels = [group for tag, group in groups.items() if tag.startswith("patches-v")]
    require(0 < len(channels) <= 100 and all(all(p+".json" in g for p in PLATFORMS) for g in channels),
            "Incomplete channels")
    return groups


def pull(row, target):
    # Fixed origin, no redirects, cookies, proxy environment or GitHub headers.
    conn = http.client.HTTPSConnection(HOST, timeout=120)
    try:
        conn.request("GET", "/_release/"+row["sha256"])
        with conn.getresponse() as response, target.open("xb") as out:
            require(response.status == 200 and response.getheader("Content-Length") == str(row["size"]),
                    "Unexpected HTTPS response")
            while block := response.read(1024**2):
                require(out.tell()+len(block) <= row["size"], "Oversize response")
                out.write(block)
    finally:
        conn.close()


def materialize(plan, folder):
    objects = folder/"objects"
    objects.mkdir()
    unique = {r["sha256"]: r for r in plan["files"]}

    def get(row):
        target = objects/row["sha256"]
        pull(row, target)
        require(target.stat().st_size == row["size"] and gh.digest(target) == row["sha256"],
                "Source SHA-256 mismatch")
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(get, unique.values()))
    for row in plan["files"]:
        path = folder/row["tag"]/row["name"]
        path.parent.mkdir(exist_ok=True)
        os.link(objects/row["sha256"], path)


def download(item, path, sha):
    with path.open("wb") as stream:
        subprocess.run(["gh", "api", gh.API+"/assets/"+str(int(item["id"])), "-H",
                        "Accept: application/octet-stream"], stdout=stream, stderr=subprocess.PIPE,
                       check=True, timeout=900)
    require(path.stat().st_size == item["size"] and gh.digest(path) == sha, "Redownload SHA-256 mismatch")


def layout(plan, groups, folder):
    ver = plan["version"]
    tag = "v"+ver
    win = f"Brassline-Windows-{tag}-Setup.exe"
    url = f"https://github.com/{gh.REPO}/releases/download/{tag}/{win}"
    releases = [
        gh.Release(tag+"-desktop", f"Brassline {tag} · Linux y macOS", gh.MAC_NOTICE),
        gh.Release(tag+"-community", f"Brassline Comunidad {ver} · Android ARM64", gh.APK_NOTICE),
    ]
    proof = gh.Release("verify-"+tag, "Verificación de parches", "Borrador de verificación")
    for key in sorted(groups):
        if key.startswith("packs-"):
            releases.append(gh.Release(key, "Brassline · Contenido "+key[-1], "Recursos compartidos del juego."))
        if key.startswith("patches-v"):
            releases.append(gh.Release(key, "Brassline · Parches para "+key[9:], "Parches automáticos del juego."))
    releases.append(gh.Release(tag, "Brassline "+tag,
        f"[Instalador para Windows x86-64]({url})\n\nSHA-256: `{groups[tag][win]['sha256']}`", stable=True))
    for release in releases:
        for name, row in groups[release.tag].items():
            path = folder/release.tag/name
            if name.endswith(".json"):
                release.manifests[path] = row["sha256"]
                proof.files[folder/proof.tag/(release.tag+"-"+name)] = row["sha256"]
            else:
                release.files[path] = row["sha256"]
    return releases, proof


def check_manifest(path, group, ver):
    payload = gh.signed_payload(path.read_bytes(), path.parent.name[9:], path.stem)
    chunks = payload["chunks"]
    require(payload["version"] == ver and 0 < payload["size"] <= 16*gh.CHUNK
            and len(chunks) == (payload["size"]+gh.CHUNK-1)//gh.CHUNK, "Invalid signed patch")
    names = set()
    for i, sha in enumerate(chunks):
        name = f"{path.stem}-{ver}-{i}.bin"
        require(group[name]["sha256"] == sha and group[name]["size"] == min(gh.CHUNK, payload["size"]-i*gh.CHUNK),
                "Wrong signed block")
        names.add(name)
    return names


def run(plan, phase, folder, verified=None):
    groups = validate(plan)
    ver, key = plan["version"], identity(plan)
    releases, proof = layout(plan, groups, folder)
    checks = [*releases, proof]
    require(phase in ("stage", "promote"), "Bad phase")
    if phase == "stage":
        index = gh.releases()
        gh.check_stable(index, ver)
        require(index.get("v"+ver, {"draft": True})["draft"], "Already published")
        print("Verifying HTTPS sources", len(plan["files"]), flush=True)
        materialize(plan, folder)
        (folder/proof.tag).mkdir()
        for release in releases:
            if release.manifests:
                used = set()
                for path in release.manifests:
                    used.update(check_manifest(path, groups[release.tag], ver))
                    os.link(path, folder/proof.tag/(release.tag+"-"+path.name))
                require(used == {p.name for p in release.files}, "Unreferenced block")
        gh.stage_files(checks, ver, public_plan=key, block=gh.format_notes(ver, plan["note"]))
    else:
        require(verified and verified["plan"] == key, "No matching verified inventory")

    index = gh.releases()
    gh.check_stable(index, ver)
    ids, reads, checked = {}, {}, {}
    for release in checks:
        remote = index[release.tag]
        if release.tag.startswith(("v", "verify-")):
            require(f"<!-- brassline-plan:{key} -->" in (remote.get("body") or ""), "Foreign release")
            require(remote["draft"] or (phase == "promote" and release is not proof), "Unexpected public tag")
        current = gh.assets(remote)
        checked[release.tag] = current
        pinned = {}
        for path, sha in release.files.items():
            item = current[path.name]
            if release is proof:
                channel, platform = path.name.rsplit("-", 1)
                row = groups[channel][platform]
            else:
                row = groups[release.tag][path.name]
            asset = gh.RemoteAsset(path.name, row["size"], item["id"])
            require(gh.matches(item, asset, sha), "Changed remote asset")
            ids[release.tag+"/"+path.name] = item["id"]
            pinned[asset] = sha
            if phase == "stage" or release is proof:
                reads[path] = (item, sha)
        release.files = pinned
    receipt = {"plan": key, "assets": identity(ids)}
    require(phase == "stage" or verified == receipt, "Changed verified IDs")

    def verify(path):
        item, sha = reads[path]
        path.parent.mkdir(exist_ok=True)
        # Never truncate a hard link to another input while verifying.
        path.unlink(missing_ok=True)
        download(item, path, sha)
    print("Verifying GitHub downloads", len(reads), flush=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, reads))
    if phase == "stage":
        return receipt
    for release in releases:
        for path in release.manifests:
            path.parent.mkdir(exist_ok=True)
            os.link(folder/proof.tag/(release.tag+"-"+path.name), path)
            check_manifest(path, groups[release.tag], ver)
        gh.check_existing(release, index[release.tag], ver, current=checked[release.tag], retry_empty=True)
    print("Promoting verified assets", flush=True)
    gh.promote(releases, ver, index, checked=checked)
    require(gh.gh("api", gh.API+"/latest", "--jq", ".tag_name").decode().strip() == "v"+ver,
            "Latest release not confirmed")
    return receipt


def execute(repo, revision):
    require(re.fullmatch("[0-9a-f]{40}", revision), "Invalid revision")
    result = dict(request=revision, status="failed")
    files = {"result.json": result}
    try:
        require(int(git(repo, "cat-file", "-s", revision+":request.json")) <= MAX_REQUEST, "Oversize order")
        raw = git(repo, "show", revision+":request.json")
        request = json.loads(raw)
        require(raw == encode(request) and set(request) == {"phase", "attempt", "plan"}
                and re.fullmatch("[0-9a-f]{32}", request["attempt"]), "Bad request")
        phase, plan = request["phase"], request["plan"]
        verified = None
        if phase == "promote":
            verified = json.loads(git(repo, "show", revision+":verified.json"))
        with tempfile.TemporaryDirectory() as tmp:
            receipt = run(plan, phase, Path(tmp), verified)
        if phase == "stage":
            files["verified.json"] = receipt
        result.update(status="ok", phase=phase, receipt=receipt)
    except Exception as exc:
        # No arbitrary request text, remote responses or URLs in public logs.
        print("Release failed:", type(exc).__name__, file=sys.stderr)
    return commit(repo, revision, files), result["status"] == "ok"


if __name__ == "__main__":
    require(os.environ["GITHUB_REPOSITORY"] == gh.REPO and os.environ["GITHUB_REF"] == REF
            and os.environ["GITHUB_EVENT_NAME"] == "push", "Wrong workflow context")
    revision = os.environ["GITHUB_SHA"]
    require(git(".", "rev-parse", "FETCH_HEAD").decode() == revision, "Superseded order")
    result, ok = execute(".", revision)
    git(".", "-c", "credential.helper=!gh auth git-credential", "push",
        "https://github.com/"+gh.REPO+".git", result+":"+REF)
    sys.exit(0 if ok else 1)
