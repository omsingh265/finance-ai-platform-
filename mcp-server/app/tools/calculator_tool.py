"""calculate: safe arithmetic via the AST (no eval)."""
import ast
import operator as op

MAX_EXPR_LEN = 500
MAX_DEPTH = 30
MAX_EXPONENT = 1000
MAX_ABS = 1e100

_BIN = {ast.Add: op.add, ast.Sub: op.sub, ast.Mult: op.mul, ast.Div: op.truediv,
        ast.FloorDiv: op.floordiv, ast.Mod: op.mod, ast.Pow: op.pow}
_UNARY = {ast.UAdd: op.pos, ast.USub: op.neg}
_FUNCS = {"round": round, "min": min, "max": max, "abs": abs, "sum": sum}


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise ValueError("only numbers are allowed")
    if abs(v) > MAX_ABS:
        raise ValueError("number too large")
    return v


def _eval(node, depth=0):
    if depth > MAX_DEPTH:
        raise ValueError("expression too deeply nested")
    if isinstance(node, ast.Expression):
        return _eval(node.body, depth + 1)
    if isinstance(node, ast.Constant):
        return _num(node.value)
    if isinstance(node, (ast.List, ast.Tuple)):
        return [_eval(e, depth + 1) for e in node.elts]
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
        return _num(_UNARY[type(node.op)](_eval(node.operand, depth + 1)))
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
        a, b = _eval(node.left, depth + 1), _eval(node.right, depth + 1)
        if isinstance(node.op, ast.Pow) and abs(b) > MAX_EXPONENT:
            raise ValueError("exponent too large")
        return _num(_BIN[type(node.op)](_num(a), _num(b)))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS and not node.keywords:
        args = [_eval(a, depth + 1) for a in node.args]
        return _num(_FUNCS[node.func.id](*args))
    raise ValueError(f"unsupported syntax: {type(node).__name__}")


def calculate(expression: str) -> dict:
    """Evaluate an arithmetic expression: + - * / // % **, parentheses, round/min/max/abs/sum."""
    try:
        if not isinstance(expression, str) or not expression.strip():
            return {"error": "expression must be a non-empty string"}
        if len(expression) > MAX_EXPR_LEN:
            return {"error": "expression too long"}
        tree = ast.parse(expression.strip(), mode="eval")
        result = _eval(tree)
        if isinstance(result, float):
            result = round(result, 10)
        return {"expression": expression, "result": result}
    except ZeroDivisionError:
        return {"error": "division by zero"}
    except (ValueError, SyntaxError, TypeError, OverflowError, RecursionError, MemoryError) as e:
        return {"error": f"cannot evaluate expression: {e}"}
    except Exception as e:
        return {"error": f"cannot evaluate expression: {type(e).__name__}"}
