import { Router, Request } from "express";
import { authenticate } from "../../common/middlewares/auth.middleware";
import { checkPermission } from "../../common/middlewares/rbac.middleware";
import { validateBody } from "../../common/middlewares/validate.middleware";
import { auditLog } from "../../common/middlewares/auditLogger.middleware";
import { userController } from "./user.controller";
import { User } from "./user.model";
import {
  changePasswordSchema,
  createUserSchema,
  updateMeSchema,
  updateUserSchema,
} from "./user.validation";

const router = Router();
const userSnapshot = (req: Request) => User.findById(req.params.id ?? req.user?.sub).lean();

router.use(authenticate);

// Self-service routes (any authenticated user)
router.get("/me", userController.me);
router.put("/me", validateBody(updateMeSchema), auditLog("users", "update", userSnapshot), userController.updateMe);
router.put("/me/change-password", validateBody(changePasswordSchema), auditLog("users", "update"), userController.changePassword);

// Admin user-management routes
router.get("/", checkPermission("users", "read"), userController.getAll);
router.get("/:id", checkPermission("users", "read"), userController.getById);

router.post(
  "/",
  checkPermission("users", "create"),
  validateBody(createUserSchema),
  auditLog("users", "create"),
  userController.create
);

router.put(
  "/:id",
  checkPermission("users", "update"),
  validateBody(updateUserSchema),
  auditLog("users", "update", userSnapshot),
  userController.update
);

router.delete(
  "/:id",
  checkPermission("users", "delete"),
  auditLog("users", "delete", userSnapshot),
  userController.remove
);

export default router;
