CREATE TYPE "TimesheetStatus" AS ENUM (
    'DRAFT',
    'SUBMITTED',
    'ED_REVIEW',
    'RETURNED',
    'APPROVED'
);

CREATE TYPE "TimesheetDirectorDecision" AS ENUM (
    'FORWARDED',
    'RETURNED'
);

CREATE TYPE "TimesheetEdDecision" AS ENUM (
    'APPROVED',
    'RETURNED'
);

ALTER TABLE "Timesheet"
    ALTER COLUMN "date" DROP NOT NULL,
    ALTER COLUMN "department" DROP NOT NULL,
    ALTER COLUMN "project" DROP NOT NULL,
    ALTER COLUMN "activities" DROP NOT NULL,
    ALTER COLUMN "status" DROP NOT NULL,
    ALTER COLUMN "submissionDate" DROP NOT NULL,
    ADD COLUMN "workDate" DATE,
    ADD COLUMN "departmentId" TEXT,
    ADD COLUMN "workflowStatus" "TimesheetStatus",
    ADD COLUMN "submittedAt" TIMESTAMP(3),
    ADD COLUMN "directorDecision" "TimesheetDirectorDecision",
    ADD COLUMN "directorReviewedAt" TIMESTAMP(3),
    ADD COLUMN "directorReviewedById" TEXT,
    ADD COLUMN "edDecision" "TimesheetEdDecision",
    ADD COLUMN "edReviewedAt" TIMESTAMP(3),
    ADD COLUMN "edReviewedById" TEXT,
    ADD COLUMN "currentReturnReason" TEXT;

CREATE TABLE "ProjectDepartment" (
    "projectId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,

    CONSTRAINT "ProjectDepartment_pkey" PRIMARY KEY ("projectId", "departmentId")
);

CREATE TABLE "TimesheetActivity" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "minutesSpent" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimesheetActivity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Timesheet_id_departmentId_key"
    ON "Timesheet"("id", "departmentId");
CREATE INDEX "Timesheet_departmentId_workflowStatus_workDate_idx"
    ON "Timesheet"("departmentId", "workflowStatus", "workDate");
CREATE INDEX "Timesheet_employeeId_workflowStatus_idx"
    ON "Timesheet"("employeeId", "workflowStatus");
CREATE INDEX "Timesheet_workflowStatus_submittedAt_idx"
    ON "Timesheet"("workflowStatus", "submittedAt");

CREATE INDEX "ProjectDepartment_departmentId_idx"
    ON "ProjectDepartment"("departmentId");

CREATE UNIQUE INDEX "TimesheetActivity_timesheetId_sortOrder_key"
    ON "TimesheetActivity"("timesheetId", "sortOrder");
CREATE INDEX "TimesheetActivity_projectId_departmentId_idx"
    ON "TimesheetActivity"("projectId", "departmentId");

ALTER TABLE "Timesheet"
    ADD CONSTRAINT "Timesheet_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Timesheet"
    ADD CONSTRAINT "Timesheet_directorReviewedById_fkey"
    FOREIGN KEY ("directorReviewedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Timesheet"
    ADD CONSTRAINT "Timesheet_edReviewedById_fkey"
    FOREIGN KEY ("edReviewedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ProjectDepartment"
    ADD CONSTRAINT "ProjectDepartment_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ProjectDepartment"
    ADD CONSTRAINT "ProjectDepartment_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimesheetActivity"
    ADD CONSTRAINT "TimesheetActivity_timesheetId_departmentId_fkey"
    FOREIGN KEY ("timesheetId", "departmentId")
    REFERENCES "Timesheet"("id", "departmentId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimesheetActivity"
    ADD CONSTRAINT "TimesheetActivity_projectId_departmentId_fkey"
    FOREIGN KEY ("projectId", "departmentId")
    REFERENCES "ProjectDepartment"("projectId", "departmentId")
    ON DELETE RESTRICT ON UPDATE CASCADE;
