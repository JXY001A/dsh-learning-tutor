import sympy as sp

x = sp.Symbol("x")
f = x**2 * sp.sin(x)
derivative = sp.diff(f, x)
print(derivative)
print(derivative.subs(x, 0))
