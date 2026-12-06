import { PrismaClient } from "@prisma/client";
import { verifyAccessToken } from "../utils/tokens.js";

const prisma = new PrismaClient();

export async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const payload = verifyAccessToken(token);
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.active) return res.status(401).json({ error: "Unauthorized" });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
}

export function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "Forbidden" });
    next();
  };
}

export function requireDepartment(deptParam = "department") {
  return async (req, res, next) => {
    if (req.user.role === "Executive Director" || req.user.role === "Administrator") return next();
    const dept = req.params[deptParam] || req.body?.department;
    if (!dept) return next();
    if (req.user.role === "Director") {
      try {
        const assignments = await prisma.userDepartment.findMany({
          where: { userId: req.user.id },
          select: { department: { select: { id: true, name: true } } }
        });
        const assigned = assignments.some(({ department }) => department.id === dept || department.name === dept);
        if (!assigned) return res.status(403).json({ error: "Forbidden" });
        return next();
      } catch (error) {
        return next(error);
      }
    }
    // employee ownership handled separately
    next();
  };
}
