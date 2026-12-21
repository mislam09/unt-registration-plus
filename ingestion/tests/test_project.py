import json
import re
import tomllib
from pathlib import Path

HERE = Path(__file__).parent.parent


def test_project_dependencies_repeat_the_hashed_runtime_pins():
    text = (HERE / "requirements-runtime.txt").read_text()
    lines = text.replace("\\\n", " ").splitlines()
    pins = [re.sub(r"\s+--hash=\S+", "", line).strip() for line in lines]
    pins = [pin for pin in pins if pin and not pin.startswith("#")]
    project = tomllib.loads((HERE / "pyproject.toml").read_text())["project"]
    assert project["dependencies"] == pins
    assert project["requires-python"] == ">=3.13"


def test_the_release_version_is_left_to_package_json():
    project = tomllib.loads((HERE / "pyproject.toml").read_text())["project"]
    assert "version" not in project
    assert project["dynamic"] == ["version"]
    assert "version" in json.loads((HERE.parent / "package.json").read_text())
