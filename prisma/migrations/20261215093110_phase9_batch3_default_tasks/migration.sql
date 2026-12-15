-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "autoCreateDefaultTasks" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Task" ALTER COLUMN "dueDate" DROP NOT NULL;
