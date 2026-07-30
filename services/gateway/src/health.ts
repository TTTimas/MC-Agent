export type Health = {
  service: 'gateway';
  status: 'ok';
};

export function health(): Health {
  return { service: 'gateway', status: 'ok' };
}
