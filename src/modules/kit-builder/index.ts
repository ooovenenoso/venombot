import type { ModuleContext } from '../index.js';
import {
  handleKitBuilderAutocomplete,
  handleKitBuilderCommand,
  kitBuilderCommandData,
} from './command.js';

export function register(ctx: ModuleContext): void {
  ctx.addCommand('kitbuilder', kitBuilderCommandData, handleKitBuilderCommand);
  ctx.addAutocomplete('kitbuilder', handleKitBuilderAutocomplete);
  ctx.log.info('kit builder registered');
}
