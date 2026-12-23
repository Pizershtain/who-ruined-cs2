import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { importRequestSchema } from '@who-ruined/contracts';
import { ImportDemos } from '../../application/use-cases/import-demos.js';
import { ApiError } from '../../safe-exception.filter.js';
import { assertExactQuery } from '../../http-validation.js';

@Controller('demo-imports')
export class DemoImportController {
  constructor(@Inject(ImportDemos) private readonly imports: ImportDemos) {}

  @Post()
  @HttpCode(202)
  start(@Req() request: Request, @Body() body: unknown) {
    assertExactQuery(request, []);
    const input = importRequestSchema.safeParse(body);
    if (!request.is('application/json') || !input.success) throw new ApiError('INVALID_REQUEST', 'Invalid import request.', 400);
    return this.imports.start(input.data.links);
  }

  @Get(':id')
  status(@Req() request: Request, @Param('id') id: string) {
    assertExactQuery(request, []);
    return this.imports.status(id);
  }
}
