import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Linking,
  StatusBar as RNStatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { RootStackParamList } from '../navigation/types';
import { Colors, Spacing, BorderRadius, Typography, Shadows } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';

type Props = NativeStackScreenProps<RootStackParamList, 'HelpSupport'>;

const FAQS = [
  {
    q: 'How does SplitMate simplify group debts?',
    a: 'SplitMate calculates the net balance for every member in your group across all expenses and settlements. It then matches debtors and creditors using a greedy algorithm to reduce crisscrossing payments into the minimum direct transfers possible.',
  },
  {
    q: 'How do UPI settle-ups work?',
    a: 'When you tap "Pay via UPI", SplitMate creates a standard upi://pay deep link intent pre-filled with the payee VPA and exact settlement amount. This opens installed UPI apps like Google Pay, PhonePe, or Paytm automatically.',
  },
  {
    q: 'Are my group expenses synced in real-time?',
    a: 'Yes! All groups, member balance shares, expenses, and recorded settlements are stored in Cloud Firestore and update live in real-time across all group members.',
  },
  {
    q: 'How do recurring bills and Splitwise imports work?',
    a: 'You can schedule recurring rent or subscription splits and import your existing Splitwise groups and balances directly from the Account tab under Preferences & Tools. SplitMate keeps transactions in Indian Rupee (₹) with native UPI support.',
  },
];

export default function HelpSupportScreen({ navigation }: Props) {
  const { colors, isDark } = useTheme();
  const dialog = useDialog();
  const [expandedIndex, setExpandedIndex] = useState<number | null>(0);

  const handleContactSupport = () => {
    const emailUrl = 'mailto:support@fyndralabs.com?subject=SplitMate%20Support%20Inquiry';
    Linking.openURL(emailUrl).catch(() => {
      dialog.showAlert(
        'Contact Support',
        'Please send your feedback or support inquiry to:\n\nsupport@fyndralabs.com'
      );
    });
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <RNStatusBar backgroundColor={colors.background} barStyle={isDark ? "light-content" : "dark-content"} translucent />
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.onBackground} />
        </TouchableOpacity>
        <Text style={[styles.topBarTitle, { color: colors.onBackground }]}>Help & Support</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Contact Banner */}
        <View style={[styles.contactCard, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
          <MaterialIcons name="headset-mic" size={32} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.contactTitle, { color: colors.onSurface }]}>Need direct assistance?</Text>
            <Text style={[styles.contactSub, { color: colors.onSurfaceVariant }]}>Our support team is available 24/7 to help you.</Text>
          </View>
          <TouchableOpacity style={[styles.contactBtn, { backgroundColor: colors.primary }]} onPress={handleContactSupport}>
            <Text style={[styles.contactBtnText, { color: colors.onPrimary }]}>Email Us</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.onBackground }]}>Frequently Asked Questions</Text>

        <View style={styles.faqList}>
          {FAQS.map((faq, index) => {
            const isExpanded = expandedIndex === index;
            return (
              <View key={index} style={[styles.faqItem, { backgroundColor: colors.surfaceContainerLowest, borderColor: colors.divider }]}>
                <TouchableOpacity
                  style={styles.faqHeader}
                  onPress={() => setExpandedIndex(isExpanded ? null : index)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.faqQuestion, { color: colors.onSurface }]}>{faq.q}</Text>
                  <MaterialIcons
                    name={isExpanded ? 'expand-less' : 'expand-more'}
                    size={24}
                    color={colors.primary}
                  />
                </TouchableOpacity>
                {isExpanded && <Text style={[styles.faqAnswer, { color: colors.onSurfaceVariant }]}>{faq.a}</Text>}
              </View>
            );
          })}
        </View>

        <TouchableOpacity
          style={[styles.webFaqBtn, { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest }]}
          onPress={() => Linking.openURL('https://www.fyndralabs.com/products/splitmate#faq')}
          activeOpacity={0.8}
        >
          <MaterialIcons name="open-in-new" size={18} color={colors.primary} />
          <Text style={[styles.webFaqText, { color: colors.primary }]}>View Complete FAQ & Terms on the Web</Text>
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
  scroll: { paddingHorizontal: Spacing.containerMargin, paddingBottom: Spacing.xxl, gap: Spacing.lg },
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    ...Shadows.card,
    borderWidth: 1,
  },
  contactTitle: { ...Typography.titleMd, fontSize: 15 },
  contactSub: { ...Typography.bodyMd, fontSize: 12, marginTop: 2 },
  contactBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
  },
  contactBtnText: { ...Typography.titleMd, fontSize: 12 },
  sectionTitle: { ...Typography.titleMd },
  faqList: { gap: Spacing.sm },
  faqItem: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1,
    ...Shadows.card,
  },
  faqHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  faqQuestion: { ...Typography.bodyLg, flex: 1, fontWeight: '600', fontSize: 14 },
  faqAnswer: { ...Typography.bodyMd, marginTop: Spacing.sm, lineHeight: 20 },
  webFaqBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: Spacing.lg,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    marginTop: Spacing.sm,
    ...Shadows.card,
  },
  webFaqText: {
    ...Typography.titleSm,
    fontWeight: '600',
  },
});
