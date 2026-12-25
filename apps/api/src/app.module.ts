import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AuthController, SessionGuard } from "./auth.js";
import { DocumentsController } from "./documents.controller.js";
import { ErrorsFilter } from "./errors.filter.js";
import { HealthController } from "./health.controller.js";
import { PrismaService } from "./prisma.service.js";
import { QueueService } from "./queue.service.js";
import { ValuesController } from "./values.controller.js";

@Module({
  controllers: [AuthController, HealthController, DocumentsController, ValuesController],
  providers: [
    PrismaService,
    QueueService,
    { provide: APP_FILTER, useClass: ErrorsFilter },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
})
export class AppModule {}
