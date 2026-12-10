import { romServices, romServiceByEntry, type RomServiceId } from '../services.ts';
import { readRomCallArguments, RomHleUnsupportedError, romReturnOpcode, type S9HleCore } from './frame.ts';

export type RomServiceHandler = (arguments_: readonly number[]) => number | void;
export type RomServiceHandlerMap = Partial<Record<RomServiceId, RomServiceHandler>>;

export interface RomHleCallEvent {
  entry: number;
  service: RomServiceId;
  arguments: readonly number[];
}

export interface RomHleDispatcherOptions {
  core: S9HleCore;
  handlers: RomServiceHandlerMap;
  onCall?: (event: RomHleCallEvent) => void;
}

export function createRomHleDispatcher({ core, handlers, onCall }: RomHleDispatcherOptions) {
  const supportedServices = Object.keys(handlers)
    .filter((id): id is RomServiceId => id in romServices)
    .sort();

  return {
    supportedServices,
    call(entry: number): number {
      const service = romServiceByEntry.get(entry);
      if (!service) throw new RomHleUnsupportedError(entry, null, 'unknown fixed-ROM service entry');

      const handler = handlers[service.id];
      if (!handler) throw new RomHleUnsupportedError(entry, service.id, 'service has no implemented HLE contract');

      const arguments_ = readRomCallArguments(core, service.argumentWords);
      onCall?.({ entry, service: service.id, arguments: arguments_ });
      return romReturnOpcode(handler(arguments_));
    },
    isSupported(entry: number): boolean {
      const service = romServiceByEntry.get(entry);
      return Boolean(service && handlers[service.id]);
    }
  };
}

export { RomHleUnsupportedError };
