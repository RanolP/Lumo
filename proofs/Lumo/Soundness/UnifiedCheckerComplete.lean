import Lumo.Soundness.UnifiedChecker

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! Completeness of the annotated checker: every frame-free `CompTy` derivation can be
annotated so that `okC` accepts it at a head type that widens to the derived type. The
statement holds for every larger effect set, because `effects` weakens and the checker's
fresh boundaries depend on the effect set. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem ValsTy.regular' : ∀ {vs : List Val} {ts : List VTy}, ValsTy sig s A Γ Δ vs ts → VWFs s [] ts
  | [], _, h => by cases h; exact .nil
  | _ :: _, _, h => by cases h with | cons hv hvs => exact .cons hv.regular (ValsTy.regular' hvs)

theorem checkVs_of : ∀ (as : List AVal) (ts : List VTy), okVs sig s A Γ Δ as = true →
    SubVs (AVals.ty as) ts → VWFs s [] ts → checkVs sig s A Γ Δ as ts = true
  | [], [], _, _, _ => by simp [checkVs]
  | a :: as, t :: ts, h, hs, hw => by
    simp only [okVs, Bool.and_eq_true] at h
    simp only [AVals.ty] at hs
    cases hs with
    | cons hs1 hs2 =>
      cases hw with
      | cons hw1 hw2 =>
        simp only [checkVs, Bool.and_eq_true, subV_iff_SubV, vwf_iff]
        exact ⟨⟨⟨h.1, hs1⟩, hw1⟩, checkVs_of as ts h.2 hs2 hw2⟩
  | [], _ :: _, _, hs, _ => by simp only [AVals.ty] at hs; cases hs
  | _ :: _, [], _, hs, _ => by simp only [AVals.ty] at hs; cases hs

section
variable {sig : Signature} (hsig : sig.WellFormed)
include hsig

/-- Annotating a handler's clauses, one fresh boundary per clause. -/
theorem clauses_complete {cs : List Clause} {caps : List String} {L : List Nat}
    {s : Scope} {A : AbortEnv} {Γ : List VTy} {Δ : ComputationContext} {es es' : EffectSet} {r : VTy}
    (h2 : ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params)
    (ih : ∀ cap op (o : Operation) b, cap ∈ caps → OperationAt sig cap op o → Clause.mk cap op o.params b ∈ cs →
      ∀ l, l ∉ L → l ∉ Scope.labels s → FrameFree (b.labelAbort l) → ∀ es', Included es es' →
        ∃ a : AComp, a.erase = b.labelAbort l ∧
          okC sig (.abort l :: s) ((l, r) :: A) (o.params ++ Γ) Δ es' a = true ∧
          Widen (.abort l :: s) a.ty (.ret o.result))
    (hes : Included es es') :
    ∀ cs' : List Clause, (∀ cl ∈ cs', cl ∈ cs) → Clauses.FrameFree cs' →
      ∃ as : List AClause, AClauses.erase as = cs' ∧ okClauses sig s A Γ Δ es' r as = true
  | [], _, _ => ⟨[], rfl, by simp [okClauses]⟩
  | .mk cap op ts b :: cs', hsub, ff => by
    obtain ⟨as, he, hok⟩ := clauses_complete h2 ih hes cs' (fun cl h => hsub cl (.tail _ h)) ff.2
    have hmem := hsub _ List.mem_cons_self
    obtain ⟨hcap, o, ho, rfl⟩ := h2 cap op ts b hmem
    obtain ⟨l, hl⟩ := fresh_exists (L ++ ctxLabels s A Γ Δ es' ++ r.labels ++ b.labels)
    simp only [List.mem_append, not_or] at hl
    have hls : l ∉ Scope.labels s := fun h => hl.1.1.2 (by simp [ctxLabels, h])
    obtain ⟨a, hea, hoka, hwa⟩ := ih cap op o b hcap ho hmem l hl.1.1.1 hls
      ((Comp.frameFree_labelAbort b l).mpr ff.1) es' hes
    have hun : a.erase.unlabel l = b := by rw [hea]; exact Comp.unlabel_labelAbort b l hl.2
    refine ⟨.mk cap op o.params l a :: as, by simp [AClauses.erase, hun, he], ?_⟩
    simp only [okClauses, Bool.and_eq_true, hok, and_true, Bool.not_eq_true', memb_eq_false, hun,
      List.all_eq_true, Bool.or_eq_true, decide_eq_false_iff_not, Bool.and_eq_false_iff,
      List.mem_append, not_or]
    refine ⟨⟨⟨hl.1.1.2, hl.1.2⟩, hl.2⟩, fun d hd => ?_⟩
    by_cases hn : d.name = cap
    · refine .inr fun o' ho' => ?_
      by_cases hm : o'.name = op ∧ o'.params = o.params
      · have := operation_unique hsig ⟨d, hd, hn, ho', hm.1⟩ ho
        subst this
        exact .inr ⟨hoka, wideC_iff.mpr hwa⟩
      · refine .inl ?_
        by_cases h1 : o'.name = op
        · exact .inr (fun h2 => hm ⟨h1, h2⟩)
        · exact .inl h1
    · exact .inl hn

/-- Completeness: a typed frame-free computation has an accepted annotation whose head type
widens to the derived type, under every larger effect set. -/
theorem okC_complete_all (h : CompTy sig s A Γ Δ es c r) : FrameFree c → ∀ es', Included es es' →
    ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es' a = true ∧ Widen s a.ty r := by
  refine CompTy.rec
    (motive_1 := fun s A Γ Δ v t _ => v.FrameFree →
      ∃ a : AVal, a.erase = v ∧ okV sig s A Γ Δ a = true ∧ SubV a.ty t)
    (motive_2 := fun s A Γ Δ es c r _ => FrameFree c → ∀ es', Included es es' →
      ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es' a = true ∧ Widen s a.ty r)
    (motive_3 := fun s A Γ Δ vs ts _ => Vals.FrameFree vs →
      ∃ as : List AVal, AVals.erase as = vs ∧ okVs sig s A Γ Δ as = true ∧ SubVs (AVals.ty as) ts)
    (motive_4 := fun s A Γ Δ cs rs _ => Comps.FrameFree cs →
      ∃ as : List AComp, AComps.erase as = cs ∧ checkCs sig s A Γ Δ as rs = true)
    (motive_5 := fun s A Γ Δ es fs ts _ => Fields.FrameFree fs → ∀ es', Included es es' →
      ∃ as : List AField, AFields.erase as = fs ∧ AFields.types as = ts ∧ okFields sig s A Γ Δ es' as = true)
    (motive_6 := fun s A Γ Δ es t bs r _ => Cases.FrameFree bs → ∀ es', Included es es' →
      ∃ as : List ACase, ACases.erase as = bs ∧ okCases sig s A Γ Δ es' t r as = true)
    (motive_7 := fun s A Γ Δ es r cs _ _ => Clauses.FrameFree cs → ∀ es', Included es es' →
      ∃ as : List AClause, AClauses.erase as = cs ∧ okClauses sig s A Γ Δ es' r as = true)
    (motive_8 := fun s A Γ Δ es r bs _ => Bindings.FrameFree bs → ∀ es', Included es es' →
      ∃ as : List ABinding, ABindings.erase as = bs ∧ okBindings sig s A Γ Δ es' r as = true)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub
    ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler
    ?cwith ?cabort ?cperform ?cframe ?csub ?ceff
    ?vsnil ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bnil ?bcons ?frm h
  case vvar =>
    intro Γ i t s A Δ hi hw _
    refine ⟨.var i t, rfl, ?_, .refl⟩
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq, vwf_iff]
    exact ⟨hi, hw⟩
  case vtag => intros; exact ⟨.tag _, rfl, by simp [okV], .refl⟩
  case vcap =>
    intro s l a c A Γ Δ hm _
    exact ⟨.cap l a c, rfl, by simpa [okV, memb_iff] using hm, .refl⟩
  case vtuple =>
    intro s A Γ Δ vs ts _ ih ff
    obtain ⟨as, he, hok, hs⟩ := ih ff
    exact ⟨.tuple as, by simp [AVal.erase, he], by simpa [okV] using hok, by simpa [AVal.ty] using SubV.tuple hs⟩
  case vthunk =>
    intro captures s r A Γ Δ c hi hw _ ih ff
    obtain ⟨a, he, hok, hwa⟩ := ih ff _ (fun _ h => h)
    refine ⟨.thunk captures r a, by simp [AVal.erase, he], ?_, .refl⟩
    simp only [okV, Bool.and_eq_true, inclb_iff, cwf_iff, wideC_iff]
    rw [← restrict_eq]
    exact ⟨⟨⟨hi, hw⟩, hok⟩, hwa⟩
  case vroll =>
    intro s x t A Γ Δ v hw hv ih ff
    obtain ⟨a, he, hok, hs⟩ := ih ff
    refine ⟨.roll x t a, by simp [AVal.erase, he], ?_, .refl⟩
    simp only [okV, Bool.and_eq_true, vwf_iff, subV_iff_SubV]
    exact ⟨⟨⟨hw, hok⟩, hs⟩, hv.regular⟩
  case vunroll =>
    intro s A Γ Δ v x t _ hw hw' ih ff
    obtain ⟨a, he, hok, hs⟩ := ih ff
    refine ⟨.unroll x t a, by simp [AVal.erase, he], ?_, .refl⟩
    simp only [okV, Bool.and_eq_true, vwf_iff, subV_iff_SubV]
    exact ⟨⟨⟨hok, hs⟩, hw⟩, hw'⟩
  case vsub =>
    intro s A Γ Δ v t u _ hs _ ih ff
    obtain ⟨a, he, hok, hs'⟩ := ih ff
    exact ⟨a, he, hok, .trans hs' hs⟩
  case cvar =>
    intro Δ i sc r s es A Γ hl hi he hw _ es' hes
    refine ⟨.var i r, rfl, ?_, .inl rfl⟩
    simp only [okC, hl, Bool.and_eq_true, decide_true, true_and, inclb_iff, effInclb_iff, cwf_iff]
    exact ⟨⟨hi, fun x h => hes x (he x h)⟩, hw⟩
  case cret =>
    intro s A Γ Δ v t es hv ih ff es' _
    obtain ⟨a, he, hok, hs⟩ := ih ff
    exact ⟨.ret a, by simp [AComp.erase, he], by simpa [okC] using hok, .inr ⟨.ret hs, .ret hv.regular⟩⟩
  case clet =>
    intro s A Γ Δ es c t b r _ _ ihc ihb ff es' hes
    obtain ⟨ac, hec, hokc, hwc⟩ := ihc ff.1 es' hes
    obtain ⟨ab, heb, hokb, hwb⟩ := ihb ff.2 es' hes
    refine ⟨.letE t ac ab, by simp [AComp.erase, hec, heb], ?_, hwb⟩
    simp only [okC, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hokc, hwc⟩, hokb⟩
  case cforce =>
    intro s A Γ Δ v captures r es hv ih ff es' _
    obtain ⟨a, he, hok, hs⟩ := ih ff
    refine ⟨.force captures r a, by simp [AComp.erase, he], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, subV_iff_SubV, vwf_iff]
    exact ⟨⟨hok, hs⟩, hv.regular⟩
  case cfn =>
    intro s cs fs vs r A Γ Δ b es pc hpc hcs hw _ ih ff es' _
    obtain ⟨a, he, hok, hwa⟩ := ih ff fs (fun _ h => h)
    refine ⟨.fn pc fs vs cs r a, by simp [AComp.erase, he], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, inclb_iff, cwfs_iff, cwf_iff, wideC_iff]
    exact ⟨⟨⟨⟨hpc, hcs⟩, hw⟩, hok⟩, hwa⟩
  case capp =>
    intro s A Γ Δ es f fs ts rs r vs cs _ hfs hvs _ ihf ihvs ihcs ff es' hes
    obtain ⟨af, hef, hokf, hwf⟩ := ihf ff.1 es' hes
    obtain ⟨avs, hevs, hokvs, hsvs⟩ := ihvs ff.2.1
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2.2
    refine ⟨.app fs ts rs r af avs acs, by simp [AComp.erase, hef, hevs, hecs], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, wideC_iff, effInclb_iff]
    exact ⟨⟨⟨⟨hokf, hwf⟩, fun x h => hes x (hfs x h)⟩, checkVs_of avs ts hokvs hsvs (ValsTy.regular' hvs)⟩,
      hokcs⟩
  case cglobal =>
    intro f refs s A Γ Δ caps es hf hrefs hcaps hinc hw ih ff es' _
    obtain ⟨acs, he, hok, hs⟩ := ih ff
    refine ⟨.global f refs acs, by simp [AComp.erase, he], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq, inclb_iff, cwf_iff]
    exact ⟨⟨⟨⟨hf, hrefs⟩, checkVs_of acs _ hok hs (ValsTy.regular' hcaps)⟩, hinc⟩, hw⟩
  case cbundle =>
    intro s A Γ Δ es fs ts _ hnd ih ff es' hes
    obtain ⟨as, he, hty, hok⟩ := ih ff es' hes
    refine ⟨.bundle as, by simp [AComp.erase, he], ?_, .inl (by simp [AComp.ty, hty])⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, he]
    exact ⟨hok, hnd⟩
  case cbapp =>
    intro s A Γ Δ es c ts tag r _ hm ih ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ih ff es' hes
    refine ⟨.bundleApp ts r a tag, by simp [AComp.erase, he], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, wideC_iff, memb_iff]
    exact ⟨⟨hok, hw⟩, hm⟩
  case cmatch =>
    intro s A Γ Δ v t bs es r hv hex _ ihv ihcs ff es' hes
    obtain ⟨av, hev, hokv, hsv⟩ := ihv ff.1
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2 es' hes
    refine ⟨.matchE t r av acs, by simp [AComp.erase, hev, hecs], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, subV_iff_SubV, vwf_iff, hecs]
    exact ⟨⟨⟨⟨hokv, hsv⟩, hv.regular⟩, (exhaustive_iff _ _).mp hex⟩, hokcs⟩
  case cdup =>
    intro s A Γ Δ v t es b r hv _ ihv ihb ff es' hes
    obtain ⟨av, hev, hokv, hsv⟩ := ihv ff.1
    obtain ⟨ab, heb, hokb, hwb⟩ := ihb ff.2 es' hes
    refine ⟨.dup t av ab, by simp [AComp.erase, hev, heb], ?_, hwb⟩
    simp only [okC, Bool.and_eq_true, subV_iff_SubV, vwf_iff]
    exact ⟨⟨⟨hokv, hsv⟩, hv.regular⟩, hokb⟩
  case cdrop =>
    intro s A Γ Δ v t es _ ihv ff es' _
    obtain ⟨av, hev, hokv, _⟩ := ihv ff
    exact ⟨.drop av, by simp [AComp.erase, hev], by simpa [okC] using hokv, .inl rfl⟩
  case chandler =>
    intro s r A Γ Δ es cs caps hw hnd hcl ihcl ff es' hes
    obtain ⟨acs, he, hok⟩ := ihcl ff es' hes
    refine ⟨.handler r caps acs, by simp [AComp.erase, he], ?_, .inl rfl⟩
    have hshape : clausesShape sig caps cs = true := by
      cases hcl with
      | mk L h1 h2 h3 _ h5 => exact clausesShape_iff.mpr ⟨⟨h1, h2, h3⟩, h5⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, he]
    exact ⟨⟨⟨hw, hnd⟩, hshape⟩, hok⟩
  case cwith =>
    intro s r bs A Γ Δ es b L hw hnd _ _ ihbs ihb ff es' hes
    obtain ⟨abs, hebs, hokbs⟩ := ihbs ff.1 es' hes
    obtain ⟨l, hl⟩ := fresh_exists (L ++ ctxLabels s A Γ Δ es' ++ b.labels)
    simp only [List.mem_append, not_or] at hl
    have hls : l ∉ Scope.labels s := fun h => hl.1.2 (by simp [ctxLabels, h])
    obtain ⟨a, he, hok, hwa⟩ := ihb l hl.1.1 hls ff.2 (capRefs l (Bindings.names bs) ++ es')
      (fun x h => by
        simp only [List.mem_append] at h ⊢
        exact h.imp_right (hes x))
    refine ⟨.withE r l abs a, by simp [AComp.erase, hebs, he], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, Bool.not_eq_true', memb_eq_false,
      wideC_iff, hebs, he, List.mem_append, not_or]
    exact ⟨⟨⟨⟨⟨hw, hnd⟩, hokbs⟩, hl.1.2, hl.2⟩, hok⟩, hwa⟩
  case cabort =>
    intro r s l A Γ Δ v es t hl hm hv ihv ff es' _
    obtain ⟨a, he, hok, hs⟩ := ihv ff
    refine ⟨.abortAt l t a, by simp [AComp.erase, he], ?_, .inl rfl⟩
    simp only [okC, hl, Bool.and_eq_true, memb_iff, subV_iff_SubV, vwf_iff]
    exact ⟨⟨⟨hm, hok⟩, hs⟩, hv.regular⟩
  case cperform =>
    intro s A Γ Δ c ref op o vs es hc ho hvs hr ihc ihvs ff es' _
    obtain ⟨ac, hec, hokc, hsc⟩ := ihc ff.1
    obtain ⟨avs, hevs, hokvs, hsvs⟩ := ihvs ff.2
    refine ⟨.perform ref o ac op avs, by simp [AComp.erase, hec, hevs], ?_, .inl rfl⟩
    simp only [okC, Bool.and_eq_true, subV_iff_SubV, vwf_iff, opAt_iff]
    exact ⟨⟨⟨⟨⟨hokc, hsc⟩, hc.regular⟩, ho⟩, checkVs_of avs _ hokvs hsvs (ValsTy.regular' hvs)⟩, hr⟩
  case cframe =>
    intros; rename_i ff _ _
    exact ff.elim
  case csub =>
    intro s A Γ Δ es c r t _ hs hw ih ff es' hes
    obtain ⟨a, he, hok, hwa⟩ := ih ff es' hes
    exact ⟨a, he, hok, .inr ⟨.trans hwa.sub hs, hw⟩⟩
  case ceff =>
    intro s A Γ Δ es c r fs _ hinc ih ff es' hes
    exact ih ff es' (fun x h => hes x (hinc x h))
  case vsnil => intros; exact ⟨[], rfl, by simp [okVs], .nil⟩
  case vscons =>
    intro s A Γ Δ v t vs ts _ _ ihv ihvs ff
    obtain ⟨a, he, hok, hs⟩ := ihv ff.1
    obtain ⟨as, hes, hoks, hss⟩ := ihvs ff.2
    exact ⟨a :: as, by simp [AVals.erase, he, hes], by simp [okVs, hok, hoks],
      by simp only [AVals.ty]; exact .cons hs hss⟩
  case csnil => intros; exact ⟨[], rfl, by simp [checkCs]⟩
  case cscons =>
    intro s A Γ Δ c r cs rs _ _ ihc ihcs ff
    obtain ⟨a, he, hok, hw⟩ := ihc ff.1 r.effects (fun _ h => h)
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2
    refine ⟨a :: acs, by simp [AComps.erase, he, hecs], ?_⟩
    simp only [checkCs, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hok, hw⟩, hokcs⟩
  case fnil => intros; exact ⟨[], rfl, rfl, by simp [okFields]⟩
  case fcons =>
    intro s A Γ Δ es c r fs ts tag _ _ ihc ihfs ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ihc ff.1 es' hes
    obtain ⟨as, hefs, hty, hoks⟩ := ihfs ff.2 es' hes
    refine ⟨.mk tag r a :: as, by simp [AFields.erase, he, hefs], by simp [AFields.types, hty], ?_⟩
    simp only [okFields, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hok, hw⟩, hoks⟩
  case knil => intros; exact ⟨[], rfl, by simp [okCases]⟩
  case kcons =>
    intro pat s A t Γ Δ es b r bs hp _ _ ihb ihbs ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ihb ff.1 es' hes
    obtain ⟨as, hecs, hoks⟩ := ihbs ff.2 es' hes
    refine ⟨.mk pat a :: as, by simp [ACases.erase, he, hecs], ?_⟩
    simp only [okCases, Bool.and_eq_true, wideC_iff, casePattern?_iff]
    exact ⟨⟨⟨hp, hok⟩, hw⟩, hoks⟩
  case clmk =>
    intro caps cs s r A Γ Δ es L _ h2 _ _ _ ih ff es' hes
    exact clauses_complete hsig h2 ih hes cs (fun _ h => h) ff
  case bnil => intros; exact ⟨[], rfl, by simp [okBindings]⟩
  case bcons =>
    intro s A Γ Δ es hd r bs ns _ _ ihh ihbs ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ihh ff.1 es' hes
    obtain ⟨as, hebs, hoks⟩ := ihbs ff.2 es' hes
    refine ⟨.mk ns a :: as, by simp [ABindings.erase, he, hebs], ?_⟩
    simp only [okBindings, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hok, hw⟩, hoks⟩
  case frm => intros; trivial

theorem okC_complete (h : CompTy sig s A Γ Δ es c r) (hff : FrameFree c) :
    ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es a = true ∧ Widen s a.ty r :=
  okC_complete_all hsig h hff es (fun _ h => h)

/-- The checker decides typing of frame-free computations up to annotation. -/
theorem okC_iff (hst : SigFormed sig) (hff : FrameFree c) :
    CompTy sig s A Γ Δ es c r ↔
      ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es a = true ∧ Widen s a.ty r :=
  ⟨fun h => okC_complete hsig h hff,
   fun ⟨a, he, hok, hw⟩ => he ▸ hw.cast (okC_sound hsig hst a hok)⟩

end

/-! Whole programs. A declaration is annotated with its call scope, the head result type of
its body, and the annotated body. -/

structure ADecl extends FunctionSig where
  pc : Scope
  ret : CTy
  body : AComp

def ADecl.erase (d : ADecl) : Decl := { d.toFunctionSig with body := d.body.erase }

def ADecl.ann (d : ADecl) : AComp := .fn d.pc d.effects d.values d.computations d.ret d.body

def sigWF (sig : Signature) : Bool :=
  decide (sig.capabilities.map Capability.name).Nodup && decide (sig.functions.map FunctionSig.name).Nodup &&
  sig.capabilities.all fun d => decide (d.operations.map Operation.name).Nodup &&
    (d.operations.all fun o => vwfs [] [] o.params && vwf [] [] o.result) && !d.operations.isEmpty

theorem sigWF_iff : sigWF sig = true ↔ sig.WellFormed := by
  simp [sigWF, Signature.WellFormed, vwfs_iff, vwf_iff, and_assoc]

def sigFormedb (sig : Signature) : Bool :=
  sig.functions.all fun fn => cwf (refScope (parameterRefs fn.capabilities)) [] fn.base

theorem sigFormedb_iff : sigFormedb sig = true ↔ SigFormed sig := by
  simp [sigFormedb, SigFormed, cwf_iff]

/-- Checks an annotated program: its signature, then each declaration's body. -/
def checkProgram (caps : List Capability) (ds : List ADecl) : Bool :=
  let sig : Signature := ⟨caps, ds.map ADecl.toFunctionSig⟩
  sigWF sig && sigFormedb sig && ds.all fun d =>
    okC sig (refScope (parameterRefs d.capabilities)) [] [] [] [] d.ann &&
      wideC (refScope (parameterRefs d.capabilities)) d.ann.ty d.toFunctionSig.base

def ADecls.program (caps : List Capability) (ds : List ADecl) : Program := ⟨caps, ds.map ADecl.erase⟩

theorem ADecls.signature (caps : List Capability) (ds : List ADecl) :
    (ADecls.program caps ds).signature = ⟨caps, ds.map ADecl.toFunctionSig⟩ := by
  simp [ADecls.program, Program.signature, ADecl.erase, Function.comp_def]

/-- Soundness for programs: an accepted annotated program erases to a well-typed one. -/
theorem checkProgram_sound (h : checkProgram caps ds = true) : (ADecls.program caps ds).WellTyped := by
  simp only [checkProgram, Bool.and_eq_true, List.all_eq_true, sigWF_iff, sigFormedb_iff, wideC_iff] at h
  obtain ⟨⟨hsig, hst⟩, hds⟩ := h
  rw [← ADecls.signature] at hsig hst hds
  refine ⟨hsig, fun d hd => ?_⟩
  simp only [ADecls.program, List.mem_map] at hd
  obtain ⟨d, hd, rfl⟩ := hd
  obtain ⟨hok, hw⟩ := hds d hd
  exact ⟨d.body.erase_frameFree, hw.cast (okC_sound hsig hst d.ann hok)⟩

theorem exists_map_of {α β : Type} {f : β → α} {P : β → Prop} :
    ∀ {l : List α}, (∀ x ∈ l, ∃ y, f y = x ∧ P y) → ∃ ys : List β, ys.map f = l ∧ ∀ y ∈ ys, P y
  | [], _ => ⟨[], rfl, fun _ h => by cases h⟩
  | x :: l, h => by
    obtain ⟨y, rfl, hy⟩ := h x List.mem_cons_self
    obtain ⟨ys, he, hys⟩ := exists_map_of (fun x hx => h x (List.mem_cons_of_mem _ hx))
    exact ⟨y :: ys, by simp [he], fun z hz => by
      rcases List.mem_cons.mp hz with rfl | hz
      · exact hy
      · exact hys z hz⟩

/-- Completeness for programs: every well-typed program has an accepted annotation. -/
theorem checkProgram_complete {p : Program} (hp : p.WellTyped) :
    ∃ ds : List ADecl, ADecls.program p.capabilities ds = p ∧ checkProgram p.capabilities ds = true := by
  have hsig := hp.1
  have hst := hp.formed
  obtain ⟨ds, he, hds⟩ := exists_map_of (f := ADecl.erase) (l := p.declarations)
    (P := fun d =>
      okC p.signature (refScope (parameterRefs d.capabilities)) [] [] [] [] d.ann = true ∧
      Widen (refScope (parameterRefs d.capabilities)) d.ann.ty d.toFunctionSig.base) (fun d hd => by
    obtain ⟨hff, ht⟩ := hp.2 d hd
    obtain ⟨a, hea, hok, hw⟩ := okC_complete hsig ht hff
    cases a <;> simp only [AComp.erase, reduceCtorEq] at hea
    rename_i pc fs vs cs r ab
    simp only [Comp.fn.injEq] at hea
    obtain ⟨rfl, rfl, rfl, hb⟩ := hea
    refine ⟨{ d.toFunctionSig with pc := pc, ret := r, body := ab }, ?_, hok, hw⟩
    cases d; simp [ADecl.erase, hb])
  have hfs : ds.map ADecl.toFunctionSig = p.signature.functions := by
    simp only [Program.signature, ← he, List.map_map]; rfl
  refine ⟨ds, by simp [ADecls.program, he], ?_⟩
  simp only [checkProgram, Bool.and_eq_true, List.all_eq_true, sigWF_iff, sigFormedb_iff, wideC_iff]
  have hsig' : (⟨p.capabilities, ds.map ADecl.toFunctionSig⟩ : Signature) = p.signature := by
    rw [hfs]; rfl
  rw [hsig']
  exact ⟨⟨hsig, hst⟩, fun d hd => hds d hd⟩

/-- The checker decides well-typedness of programs up to annotation. -/
theorem wellTyped_iff_checkProgram {p : Program} :
    p.WellTyped ↔ ∃ ds : List ADecl, ADecls.program p.capabilities ds = p ∧ checkProgram p.capabilities ds = true :=
  ⟨checkProgram_complete, fun ⟨_, he, h⟩ => he ▸ checkProgram_sound h⟩

end Lumo.Soundness.Unified
