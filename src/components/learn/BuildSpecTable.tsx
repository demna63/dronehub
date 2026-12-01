import React from 'react';
import { useLanguage } from '../../contexts/useLanguage';
import type { BuildSpecV1 } from '../../contracts/buildSpec';

/** BuildSpec v1 as a two-column table. Pure display — no derived numbers. */
const BuildSpecTable: React.FC<{ spec: BuildSpecV1 }> = ({ spec }) => {
  const { t } = useLanguage();
  const rows: [string, string | undefined][] = [
    [t('spec_firmware'), `${spec.firmware === 'inav' ? 'INAV' : 'Betaflight'}${spec.firmwareVersion ? ` ${spec.firmwareVersion}` : ''}`],
    [t('spec_frame'), `${spec.frame.sizeInch}" · ${t(`frame_type_${spec.frame.type}`)}${spec.frame.weightG ? ` · ${spec.frame.weightG} g` : ''}`],
    [t('spec_motor'), `${spec.motor.stator} · ${spec.motor.kv} KV`],
    [t('spec_prop'), `${spec.prop.diameterInch}×${spec.prop.pitch} · ${t('spec_blades', { count: spec.prop.blades })}`],
    [t('spec_battery'), `${spec.battery.cells}S${spec.battery.mah ? ` · ${spec.battery.mah} mAh` : ''}`],
    [t('spec_fc'), [spec.fc.mcu, spec.fc.gyro].filter(Boolean).join(' · ') || undefined],
    [t('spec_esc'), [spec.esc.protocol, spec.esc.pwmKhz ? `${spec.esc.pwmKhz} kHz` : ''].filter(Boolean).join(' · ') || undefined],
    [t('spec_vtx'), [spec.vtx.model, spec.vtx.region].filter(Boolean).join(' · ') || undefined],
  ];
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{t('build_spec_title')}</caption>
      <tbody>
        {rows.filter(([, v]) => v).map(([label, value]) => (
          <tr key={label} className="border-b border-line last:border-0">
            <th scope="row" className="py-2 pr-4 text-left text-xs font-bold text-ink-3">{label}</th>
            <td className="py-2 font-mono text-ink">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export default BuildSpecTable;
