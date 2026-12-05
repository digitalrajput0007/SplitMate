import React from 'react';
import {
  Modal,
  View,
  Image,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
  SafeAreaView,
  StatusBar,
  Linking,
  ActivityIndicator,
  Platform,
  Share,
} from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Colors } from '../constants/theme';
import { globalDialog } from '../context/DialogContext';

interface ImagePreviewModalProps {
  visible: boolean;
  imageUrl: string;
  onClose: () => void;
}

const { width, height } = Dimensions.get('window');

export const ImagePreviewModal = ({ visible, imageUrl, onClose }: ImagePreviewModalProps) => {
  const [downloading, setDownloading] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);

  if (!imageUrl) return null;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await Linking.openURL(imageUrl);
    } catch (error) {
      console.error('Browser redirect failed:', error);
      globalDialog.showError('Download Error', 'Could not open the receipt link.');
    } finally {
      setDownloading(false);
    }
  };

  const handleShareImage = async () => {
    setSharing(true);
    try {
      const canShareFile = await Sharing.isAvailableAsync();
      if (!canShareFile) {
        await Share.share({ message: imageUrl });
        return;
      }

      let targetUri = imageUrl;
      if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
        const destUri = `${FileSystem.cacheDirectory}splitmate_receipt_${Date.now()}.jpg`;
        const downloaded = await FileSystem.downloadAsync(imageUrl, destUri);
        targetUri = downloaded.uri;
      }

      await Sharing.shareAsync(targetUri, {
        mimeType: 'image/jpeg',
        dialogTitle: 'Share Receipt Image',
      });
    } catch (error) {
      console.warn('Receipt file share failed, falling back to link:', error);
      try {
        await Share.share({ message: imageUrl });
      } catch {}
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.container}>
        <StatusBar barStyle="light-content" backgroundColor="#000" />
        <SafeAreaView style={styles.safeArea}>
          <View style={styles.header}>
            <TouchableOpacity onPress={onClose} style={styles.closeButton}>
              <MaterialIcons name="close" size={28} color="#FFF" />
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', gap: 10, marginLeft: 'auto' }}>
              <TouchableOpacity
                onPress={handleShareImage}
                style={styles.closeButton}
                disabled={sharing || downloading}
                accessibilityLabel="Share Receipt Image"
              >
                {sharing ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <MaterialIcons name="share" size={24} color="#FFF" />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleDownload}
                style={styles.closeButton}
                disabled={downloading || sharing}
                accessibilityLabel="Download Receipt Image"
              >
                {downloading ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <MaterialIcons name="file-download" size={26} color="#FFF" />
                )}
              </TouchableOpacity>
            </View>
          </View>
          <View style={styles.imageContainer}>
            <Image
              source={{ uri: imageUrl }}
              style={styles.image}
              resizeMode="contain"
            />
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  safeArea: {
    flex: 1,
  },
  header: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  image: {
    width: width,
    height: height - 100,
  },
});
