import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { avisar } from './formato';

const LADO_MAXIMO = 1024;   // px: se ve nítida en WhatsApp y pesa ~100-250 KB
const CALIDAD_JPEG = 0.75;

export interface FotoElegida {
  uri: string;     // para mostrarla antes de guardar
  base64: string;  // JPEG para subir al servidor
}

/**
 * Elige una foto (galería o cámara), recortada cuadrada y achicada a LADO_MAXIMO en JPEG.
 * Devuelve null si el dueño cancela o no da permiso a la cámara.
 */
export async function elegirFotoProducto(origen: 'galeria' | 'camara'): Promise<FotoElegida | null> {
  const opciones: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
  let resultado: ImagePicker.ImagePickerResult;
  if (origen === 'camara') {
    const permiso = await ImagePicker.requestCameraPermissionsAsync();
    if (!permiso.granted) {
      avisar('Sin acceso a la cámara', 'Puedes darlo en los ajustes del teléfono, o elegir una foto de la galería.');
      return null;
    }
    resultado = await ImagePicker.launchCameraAsync(opciones);
  } else {
    resultado = await ImagePicker.launchImageLibraryAsync(opciones); // la galería no necesita permiso
  }
  if (resultado.canceled || !resultado.assets?.[0]) return null;

  const imagen = resultado.assets[0];
  const contexto = ImageManipulator.manipulate(imagen.uri);
  if (imagen.width > LADO_MAXIMO) contexto.resize({ width: LADO_MAXIMO, height: null });
  const lista = await (await contexto.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: CALIDAD_JPEG, base64: true });
  if (!lista.base64) return null;
  return { uri: lista.uri, base64: lista.base64 };
}
