import { SetMetadata } from '@nestjs/common';

export const MANUAL_TRANSACTION_KEY = 'novacrm:manualTransaction';

/**
 * The route gets no request transaction: its code opens short ones with
 * TenantDbService.runAs(). For file uploads, so a slow client never keeps a
 * database connection busy while it sends the file.
 */
export const ManualTransaction = (): MethodDecorator => SetMetadata(MANUAL_TRANSACTION_KEY, true);
