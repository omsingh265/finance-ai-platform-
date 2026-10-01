import pytest

from app.tools.calculator_tool import calculate


@pytest.mark.parametrize("expr,expected", [
    ("1 + 2 * 3", 7), ("(1 + 2) * 3", 9), ("10 / 4", 2.5), ("10 // 3", 3), ("10 % 3", 1),
    ("2 ** 10", 1024), ("-5 + 2", -3), ("round(10.6666, 2)", 10.67), ("max(1, 5, 3)", 5),
    ("min(4, 2)", 2), ("abs(-7)", 7), ("sum([1, 2, 3])", 6), ("12500 * 0.08", 1000.0),
])
def test_ok(expr, expected):
    assert calculate(expr)["result"] == expected


@pytest.mark.parametrize("expr", [
    "__import__('os').system('ls')", "open('/etc/passwd')", "().__class__", "a + 1",
    "2 ** 100000", "9 ** 9 ** 9", "1 / 0", "", "   ", "1 +", "'a' * 5", "lambda: 1",
    "-" * 200 + "1", "1" * 600, "abs.__call__(1)", "True + 1", "[x for x in range(3)]",
    "round(1, 2, 3, 4)", "sum(1)",
])
def test_rejected(expr):
    r = calculate(expr)
    assert "error" in r and "result" not in r


def test_never_raises_on_non_string():
    assert "error" in calculate(None)
