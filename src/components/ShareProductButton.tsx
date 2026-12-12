import { ShareItemButton } from './ShareItemButton';
import type { DigitalProductItem, ServiceItem } from '../types/studio';

interface ShareProductButtonProps {
  product: Pick<DigitalProductItem, 'id' | 'slug' | 'title'>;
  variant?: 'card' | 'card-overlay' | 'detail';
  className?: string;
}

export function ShareProductButton({
  product,
  variant = 'card',
  className = '',
}: ShareProductButtonProps) {
  return (
    <ShareItemButton
      kind="product"
      item={product}
      variant={variant}
      className={className}
    />
  );
}

interface ShareServiceButtonProps {
  service: Pick<ServiceItem, 'id' | 'slug' | 'title'>;
  variant?: 'card' | 'card-overlay' | 'detail';
  className?: string;
}

export function ShareServiceButton({
  service,
  variant = 'card',
  className = '',
}: ShareServiceButtonProps) {
  return (
    <ShareItemButton
      kind="service"
      item={service}
      variant={variant}
      className={className}
    />
  );
}

