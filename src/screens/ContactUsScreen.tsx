import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Linking,
  Share,
  Platform,
  StatusBar as RNStatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useNavigation } from '@react-navigation/native';
import Constants from 'expo-constants';
import packageJson from '../../package.json';
import { Spacing, Typography, BorderRadius, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { APP_VERSION } from '../config/appConfig';

export default function ContactUsScreen() {
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const dialog = useDialog();
  const appVersion = Constants.expoConfig?.version || packageJson.version || APP_VERSION || '1.0.35';

  const handleEmailPress = () => {
    Linking.openURL('mailto:support@fyndralabs.com?subject=SplitMate%20Support%20Request').catch(() => {
      dialog.showAlert(
        'Email Support',
        'No email app was found on this device. Please reach us at:\n\nsupport@fyndralabs.com'
      );
    });
  };

  const handleBugReportPress = () => {
    const subject = encodeURIComponent(`SplitMate Bug Report (v${appVersion})`);
    const body = encodeURIComponent(
      `Describe the issue:\n\n\n---\nApp Version: ${appVersion}\nPlatform: ${Platform.OS} ${Platform.Version}`
    );
    Linking.openURL(`mailto:support@fyndralabs.com?subject=${subject}&body=${body}`).catch(() => {
      dialog.showAlert(
        'Bug Report',
        `Please email issue details to support@fyndralabs.com (App v${appVersion}, ${Platform.OS}).`
      );
    });
  };

  const handleShareEmail = async () => {
    try {
      await Share.share({ message: 'support@fyndralabs.com' });
    } catch {
      dialog.showAlert('Support Email', 'support@fyndralabs.com');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar backgroundColor={colors.background} barStyle={isDark ? "light-content" : "dark-content"} translucent />
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Contact Us</Text>
        <View style={{ width: 48 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Support Card */}
        <View style={[styles.heroCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
          <View style={[styles.heroIconBox, { backgroundColor: colors.primaryFixed }]}>
            <MaterialIcons name="support-agent" size={28} color={colors.primary} />
          </View>
          <Text style={[styles.heroTitle, { color: colors.onSurface }]}>We're here to help</Text>
          <Text style={[styles.heroSub, { color: colors.onSurfaceVariant }]}>
            Have questions about a split balance or experiencing an issue? Get in touch with our team.
          </Text>
        </View>

        {/* Contact Options */}
        <Text style={[styles.sectionTitle, { color: colors.onBackground }]}>Get in Touch</Text>

        <TouchableOpacity style={[styles.optionCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]} onPress={handleEmailPress} activeOpacity={0.85}>
          <View style={[styles.optionIcon, { backgroundColor: colors.surfaceContainerLow }]}>
            <MaterialIcons name="email" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: colors.onSurface }]}>Email Support</Text>
            <Text style={[styles.optionSub, { color: colors.onSurfaceVariant }]}>support@fyndralabs.com</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
        </TouchableOpacity>

        <TouchableOpacity style={[styles.optionCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]} onPress={handleBugReportPress} activeOpacity={0.85}>
          <View style={[styles.optionIcon, { backgroundColor: colors.surfaceContainerLow }]}>
            <MaterialIcons name="bug-report" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: colors.onSurface }]}>Report a Bug</Text>
            <Text style={[styles.optionSub, { color: colors.onSurfaceVariant }]}>Includes app version & device diagnostics</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
        </TouchableOpacity>

        <TouchableOpacity style={[styles.optionCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]} onPress={handleShareEmail} activeOpacity={0.85}>
          <View style={[styles.optionIcon, { backgroundColor: colors.surfaceContainerLow }]}>
            <MaterialIcons name="content-copy" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: colors.onSurface }]}>Share Support Address</Text>
            <Text style={[styles.optionSub, { color: colors.onSurfaceVariant }]}>Send or copy support@fyndralabs.com</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
        </TouchableOpacity>

        <TouchableOpacity style={[styles.optionCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]} onPress={() => navigation.navigate('HelpSupport')} activeOpacity={0.85}>
          <View style={[styles.optionIcon, { backgroundColor: colors.surfaceContainerLow }]}>
            <MaterialIcons name="help-outline" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: colors.onSurface }]}>Browse Help Center & FAQ</Text>
            <Text style={[styles.optionSub, { color: colors.onSurfaceVariant }]}>Instant answers for splits, UPI, & settlements</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.outlineVariant} />
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.containerMargin,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  backBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { ...Typography.titleMd, fontWeight: '600' },
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: Spacing.xxl, gap: Spacing.md },
  heroCard: {
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    alignItems: 'center',
    gap: Spacing.xs,
    borderWidth: 1,
    ...Shadows.card,
  },
  heroIconBox: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  heroTitle: { ...Typography.headlineLgMobile, fontWeight: '600' },
  heroSub: { ...Typography.bodyMd, textAlign: 'center' },
  sectionTitle: { ...Typography.titleMd, fontWeight: '600', marginTop: Spacing.xs },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    gap: Spacing.md,
    borderWidth: 1,
    ...Shadows.card,
  },
  optionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTitle: { ...Typography.titleSm, fontWeight: '600' },
  optionSub: { ...Typography.labelMd, marginTop: 2 },
});
