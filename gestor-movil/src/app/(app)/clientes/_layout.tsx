import { Stack } from 'expo-router';

import { COLORES } from '@/components/ui';

// Lista de clientes y su ficha; cada pantalla dibuja su propio encabezado
export default function LayoutClientes() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: COLORES.fondo } }} />;
}
